// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.22;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {EnumerableMap} from "@openzeppelin/contracts/utils/structs/EnumerableMap.sol";

contract SnagHybridErc20 is
    ERC20,
    ERC20Burnable,
    AccessControl,
    ERC20Permit
{
    using EnumerableMap for EnumerableMap.AddressToUintMap;

    // ------------------------------------------------
    // ROLES
    // ------------------------------------------------
    /// @notice Role that can bulk-mint/burn or single-address mint/burn tokens.
    bytes32 public constant BALANCE_UPDATER_ROLE = keccak256("BALANCE_UPDATER_ROLE");

    // ------------------------------------------------
    // PERMISSIONS
    // ------------------------------------------------

    /// @notice Defines how an address can interact with token transfers.
    enum PermissionType {
        NONE, // 0 - No permissions
        RECEIVE_ONLY, // 1
        SEND_ONLY, // 2
        SEND_AND_RECEIVE // 3
    }

    /**
     * @notice When `freeTransfer` is true, all permission checks are skipped.
     * @dev This effectively makes the token behave like a normal ERC20.
     */
    bool public freeTransfer;

    /// @dev Stores addresses and their permission types (address → PermissionType)
    EnumerableMap.AddressToUintMap private _permissionsMap;

    // ------------------------------------------------
    // EVENTS (observability)
    // ------------------------------------------------
    event FreeTransferSet(bool enabled);
    event PermissionSet(address indexed account, PermissionType permission);

    // ------------------------------------------------
    // ERRORS
    // ------------------------------------------------
    error NotAuthorized();
    error LengthMismatch();
    error SenderNotAllowed();
    error ReceiverNotAllowed();
    error ZeroRoleAddress();

    // ------------------------------------------------
    // CONSTRUCTOR
    // ------------------------------------------------

    /**
     * @notice Initialize contract.
     * @dev Grants roles to the specified addresses and sets name and symbol.
     * @param name_ ERC20 name
     * @param symbol_ ERC20 symbol
     * @param defaultAdmin Address that receives DEFAULT_ADMIN_ROLE
     * @param balanceUpdater Address that receives BALANCE_UPDATER_ROLE
     */
    constructor(
        string memory name_,
        string memory symbol_,
        address defaultAdmin,
        address balanceUpdater
    ) ERC20(name_, symbol_) ERC20Permit(name_) {
        if (defaultAdmin == address(0) || balanceUpdater == address(0)) {
            revert ZeroRoleAddress();
        }
        // Set up roles
        _grantRole(DEFAULT_ADMIN_ROLE, defaultAdmin);
        _grantRole(BALANCE_UPDATER_ROLE, balanceUpdater);
    }

    // ------------------------------------------------
    // TRANSFER HOOK
    // ------------------------------------------------

    /**
     * @dev Ensures that token transfers only occur when the sending and receiving
     *      addresses have the correct permissions, unless `freeTransfer` is enabled.
     * @param from The sender (or zero if minting)
     * @param to The recipient (or zero if burning)
     * @param value The token amount to transfer
     */
    function _update(address from, address to, uint256 value)
        internal
        virtual
        override
    {
        // If freeTransfer is on, skip all permission checks.
        if (!freeTransfer) {
            // Mint (from == address(0)) and burn (to == address(0)) skip checks
            if (from != address(0) && to != address(0)) {
                // Enforce that `from` has send capability
                (bool existsFrom, uint256 fromPermission) = _permissionsMap.tryGet(from); // oz only supports uint256
                if (
                    !(existsFrom &&
                        (PermissionType(fromPermission) == PermissionType.SEND_ONLY ||
                         PermissionType(fromPermission) == PermissionType.SEND_AND_RECEIVE))
                ) {
                    revert SenderNotAllowed();
                }

                // Enforce that `to` has receive capability
                (bool existsTo, uint256 toPermission) = _permissionsMap.tryGet(to);
                if (
                    !(existsTo &&
                        (PermissionType(toPermission) == PermissionType.RECEIVE_ONLY ||
                         PermissionType(toPermission) == PermissionType.SEND_AND_RECEIVE))
                ) {
                    revert ReceiverNotAllowed();
                }
            }
        }

        // Perform the actual balance updates
        super._update(from, to, value);
    }

    // ------------------------------------------------
    // PERMISSION MANAGEMENT
    // ------------------------------------------------

    /**
     * @notice Modifier that requires either DEFAULT_ADMIN_ROLE or BALANCE_UPDATER_ROLE.
     */
    modifier onlyAdminOrBalanceUpdater() {
        if (
            !(hasRole(DEFAULT_ADMIN_ROLE, _msgSender()) ||
              hasRole(BALANCE_UPDATER_ROLE, _msgSender()))
        ) revert NotAuthorized();
        _;
    }

    /**
     * @notice Sets the permission of a batch of addresses.
     * @dev If permission is NONE, the address is removed from the map;
     *      otherwise it is added/updated in the map.
     * @param addrs Array of addresses to update
     * @param perms Corresponding array of PermissionType
     */
    function setPermissions(
        address[] calldata addrs,
        PermissionType[] calldata perms
    ) external onlyAdminOrBalanceUpdater {
        if (addrs.length != perms.length) revert LengthMismatch();

        for (uint256 i = 0; i < addrs.length; i++) {
            if (perms[i] == PermissionType.NONE) {
                _permissionsMap.remove(addrs[i]);
            } else {
                _permissionsMap.set(addrs[i], uint256(perms[i]));
            }
            emit PermissionSet(addrs[i], perms[i]);
        }
    }

    /**
     * @notice Returns the PermissionType of an address.
     * @param account The address to query
     * @return The current permission of the address
     */
    function getPermission(
        address account
    ) external view returns (PermissionType) {
        (bool exists, uint256 permValue) = _permissionsMap.tryGet(account);
        return exists ? PermissionType(permValue) : PermissionType.NONE;
    }

    /**
     * @notice Returns all addresses that have a non-NONE permission.
     * @return Array of addresses with active permissions
     */
    function getAllPermittedAddresses()
        external
        view
        returns (address[] memory)
    {
        uint256 length = _permissionsMap.length();
        address[] memory permittedAddresses = new address[](length);

        for (uint256 i = 0; i < length; i++) {
            (address key, ) = _permissionsMap.at(i);
            permittedAddresses[i] = key;
        }

        return permittedAddresses;
    }

    /**
     * @notice Enables or disables free transfer mode.
     * @dev Only callable by DEFAULT_ADMIN_ROLE.
     * @param enabled True to enable free transfers, false to enforce permission checks
     */
    function setFreeTransfer(
        bool enabled
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        freeTransfer = enabled;
        emit FreeTransferSet(enabled);
    }

    // ------------------------------------------------
    // MINT / BURN API
    // ------------------------------------------------

    /// @notice Role-based mint (single)
    function adminMint(address to, uint256 amount) public onlyRole(BALANCE_UPDATER_ROLE) {
        _mint(to, amount);
    }

    /// @notice Role-based burn (single)
    function adminBurn(address from, uint256 amount) public onlyRole(BALANCE_UPDATER_ROLE) {
        _burn(from, amount);
    }

    /// @notice Role-based batch mint
    function batchAdminMint(address[] calldata to, uint256[] calldata amounts) public onlyRole(BALANCE_UPDATER_ROLE) {
        if (to.length != amounts.length) revert LengthMismatch();
        for (uint256 i = 0; i < to.length; i++) {
            _mint(to[i], amounts[i]);
        }
    }

    /// @notice Role-based batch burn
    function batchAdminBurn(address[] calldata from, uint256[] calldata amounts) public onlyRole(BALANCE_UPDATER_ROLE) {
        if (from.length != amounts.length) revert LengthMismatch();
        for (uint256 i = 0; i < from.length; i++) {
            _burn(from[i], amounts[i]);
        }
    }

    // ------------------------------------------------
    // INTERFACES
    // ------------------------------------------------
    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}