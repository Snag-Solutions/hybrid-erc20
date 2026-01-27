// SPDX-License-Identifier: MIT
// Compatible with OpenZeppelin Contracts ^5.4.0
pragma solidity 0.8.22;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {ERC1155Burnable} from "@openzeppelin/contracts/token/ERC1155/extensions/ERC1155Burnable.sol";
import {ERC1155Supply} from "@openzeppelin/contracts/token/ERC1155/extensions/ERC1155Supply.sol";
import {EnumerableMap} from "@openzeppelin/contracts/utils/structs/EnumerableMap.sol";

/**
 * @title SnagHybridERC1155
 * @notice Non-upgradeable hybrid ERC-1155 mirroring SnagErc20's permission model.
 */
contract SnagHybridERC1155 is ERC1155, ERC1155Burnable, ERC1155Supply, AccessControl {
    using EnumerableMap for EnumerableMap.AddressToUintMap;

    // -------------------------
    // ROLES (kept for parity)
    // -------------------------
    /// @notice Can set base URI.
    bytes32 public constant URI_SETTER_ROLE = keccak256("URI_SETTER_ROLE");

    /// @notice Can mint/burn and perform batch balance updates.
    bytes32 public constant BALLANCE_UPDATER_ROLE = keccak256("BALLANCE_UPDATER_ROLE");

    // -------------------------
    // PERMISSIONS
    // -------------------------
    enum PermissionType {
        NONE,               // 0
        RECEIVE_ONLY,       // 1
        SEND_ONLY,          // 2
        SEND_AND_RECEIVE    // 3
    }

    /**
     * @notice When true, skips all permission checks and behaves like a normal ERC-1155.
     */
    bool public freeTransfer;

    /// @dev address => PermissionType (stored as uint256 for EnumerableMap)
    EnumerableMap.AddressToUintMap private _permissionsMap;

    // -------------------------
    // CONSTRUCTOR
    // -------------------------
    /**
     * @param baseURI Initial ERC1155 base URI
     * @param defaultAdmin Address that receives DEFAULT_ADMIN_ROLE
     * @param balanceUpdater Address that receives BALLANCE_UPDATER_ROLE
     * @param uriSetter Address that receives URI_SETTER_ROLE
     */
    constructor(
        string memory baseURI,
        address defaultAdmin,
        address balanceUpdater,
        address uriSetter
    ) ERC1155(baseURI) {
        _grantRole(DEFAULT_ADMIN_ROLE, defaultAdmin);
        _grantRole(BALLANCE_UPDATER_ROLE, balanceUpdater);
        _grantRole(URI_SETTER_ROLE, uriSetter);
    }

    // -------------------------
    // URI MANAGEMENT
    // -------------------------
    function setURI(string memory newURI) external onlyRole(URI_SETTER_ROLE) {
        _setURI(newURI);
    }

    // -------------------------
    // TRANSFER GATE
    // -------------------------
    /**
     * @dev Enforces send/receive permissions on transfers unless `freeTransfer` is enabled.
     *      Skips checks for mint (from == 0) and burn (to == 0).
     *      For batch transfers, checks once per tx (not per id).
     */
    function _update(
        address from,
        address to,
        uint256[] memory ids,
        uint256[] memory values
    ) internal virtual override(ERC1155, ERC1155Supply) {
        if (!freeTransfer) {
            if (from != address(0) && to != address(0)) {
                // Sender must be allowed to send
                (bool existsFrom, uint256 fromPerm) = _permissionsMap.tryGet(from);
                require(
                    existsFrom &&
                        (
                            PermissionType(fromPerm) == PermissionType.SEND_ONLY ||
                            PermissionType(fromPerm) == PermissionType.SEND_AND_RECEIVE
                        ),
                    "SnagHybridERC1155: Sender not allowed to send"
                );

                // Receiver must be allowed to receive
                (bool existsTo, uint256 toPerm) = _permissionsMap.tryGet(to);
                require(
                    existsTo &&
                        (
                            PermissionType(toPerm) == PermissionType.RECEIVE_ONLY ||
                            PermissionType(toPerm) == PermissionType.SEND_AND_RECEIVE
                        ),
                    "SnagHybridERC1155: Receiver not allowed to receive"
                );
            }
        }

        super._update(from, to, ids, values);
    }

    // -------------------------
    // PERMISSION MGMT
    // -------------------------
    modifier onlyAdminOrBalanceUpdater() {
        require(
            hasRole(DEFAULT_ADMIN_ROLE, _msgSender()) ||
                hasRole(BALLANCE_UPDATER_ROLE, _msgSender()),
            "SnagHybridERC1155: Must have admin or balanceUpdater role"
        );
        _;
    }

    function setPermissions(
        address[] calldata addrs,
        PermissionType[] calldata perms
    ) external onlyAdminOrBalanceUpdater {
        require(addrs.length == perms.length, "SnagHybridERC1155: Length mismatch");
        for (uint256 i = 0; i < addrs.length; i++) {
            if (perms[i] == PermissionType.NONE) {
                _permissionsMap.remove(addrs[i]);
            } else {
                _permissionsMap.set(addrs[i], uint256(perms[i]));
            }
        }
    }

    function getPermission(address account) external view returns (PermissionType) {
        (bool exists, uint256 permValue) = _permissionsMap.tryGet(account);
        return exists ? PermissionType(permValue) : PermissionType.NONE;
    }

    function getAllPermittedAddresses() external view returns (address[] memory) {
        uint256 length = _permissionsMap.length();
        address[] memory permitted = new address[](length);
        for (uint256 i = 0; i < length; i++) {
            (address key, ) = _permissionsMap.at(i);
            permitted[i] = key;
        }
        return permitted;
    }

    function setFreeTransfer(bool enabled) external onlyRole(DEFAULT_ADMIN_ROLE) {
        freeTransfer = enabled;
    }

    // -------------------------
    // MINT / BURN (ADMIN)
    // -------------------------
    function mint(
        address to,
        uint256 id,
        uint256 amount,
        bytes calldata data
    ) external onlyRole(BALLANCE_UPDATER_ROLE) {
        _mint(to, id, amount, data);
    }

    function mintBatch(
        address to,
        uint256[] calldata ids,
        uint256[] calldata amounts,
        bytes calldata data
    ) external onlyRole(BALLANCE_UPDATER_ROLE) {
        _mintBatch(to, ids, amounts, data);
    }

    /// @notice Batch mint to many recipients for a single id.
    function batchMintTo(
        address[] calldata to,
        uint256 id,
        uint256[] calldata amounts,
        bytes calldata data
    ) external onlyRole(BALLANCE_UPDATER_ROLE) {
        require(to.length == amounts.length, "SnagHybridERC1155: Length mismatch");
        for (uint256 i = 0; i < to.length; i++) {
            _mint(to[i], id, amounts[i], data);
        }
    }

    /// @notice Admin-driven batch burn for a single id across many holders.
    function batchBurnFrom(
        address[] calldata from,
        uint256 id,
        uint256[] calldata amounts
    ) external onlyRole(BALLANCE_UPDATER_ROLE) {
        require(from.length == amounts.length, "SnagHybridERC1155: Length mismatch");
        for (uint256 i = 0; i < from.length; i++) {
            _burn(from[i], id, amounts[i]);
        }
    }

    // -------------------------
    // INTERFACES
    // -------------------------
    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC1155, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}