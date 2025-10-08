# SnagHybridErc20

An ERC20 with role‑gated mint/burn and address‑level transfer permissions.

Key files
- `contracts/SnagHybridErc20.sol`
- `ignition/modules/SnagHybridErc20.ts`
- `test/SnagHybridErc20.ts`

Features
- Roles: `DEFAULT_ADMIN_ROLE`, `BALANCE_UPDATER_ROLE`.
- Transfer permissions (opt‑in) per address via `PermissionType`:
  - `NONE (0)`, `RECEIVE_ONLY (1)`, `SEND_ONLY (2)`, `SEND_AND_RECEIVE (3)`.
- `freeTransfer` switch to bypass permission checks (behaves like vanilla ERC20).
- Admin/updater APIs for single and batch mint/burn.
- Events for permission and freeTransfer changes; custom errors for clear reverts.

Transfer rules
- When `freeTransfer` is false, non-mint/burn transfers require:
  - Sender has send capability: `SEND_ONLY` or `SEND_AND_RECEIVE`.
  - Receiver has receive capability: `RECEIVE_ONLY` or `SEND_AND_RECEIVE`.
- When `freeTransfer` is true, all checks are skipped.

Management APIs
- `setPermissions(address[] addrs, PermissionType[] perms)` — Admin or updater.
- `getPermission(address)` and `getAllPermittedAddresses()` — View helpers.
- `setFreeTransfer(bool)` — Admin only.
- `adminMint/adminBurn`, `batchAdminMint/batchAdminBurn` — Updater only.

Common errors and events
- Errors: `NotAuthorized`, `LengthMismatch`, `SenderNotAllowed`, `ReceiverNotAllowed`, `ZeroRoleAddress`.
- Events: `PermissionSet(address, PermissionType)`, `FreeTransferSet(bool)`.

Quick start
```bash
pnpm i
pnpm run test
```

Hardhat tips
```bash
npx hardhat help
REPORT_GAS=true npx hardhat test
npx hardhat node
```

## Deploy with Hardhat Ignition

This repo includes an Ignition module for `SnagHybridErc20` at `ignition/modules/SnagHybridErc20.ts:1`.

Local deployment (Hardhat network)
```bash
# Start a local node in a separate terminal
npx hardhat node

# Deploy with default params: name=SnagToken, symbol=SNAG
npx hardhat ignition deploy ignition/modules/SnagHybridErc20.ts --network localhost
```

Custom parameters
```bash
npx hardhat ignition deploy ignition/modules/SnagHybridErc20.ts \
  --parameters.name "MyToken" \
  --parameters.symbol "MYT" \
  --network localhost
```

Accounts and roles
- The module uses `account(0)` for both `DEFAULT_ADMIN_ROLE` and `BALANCE_UPDATER_ROLE` by default. Adjust in `ignition/modules/SnagHybridErc20.ts:1` if you want distinct role holders.

Post‑deploy snippets
```bash
# Example: grant receive permission to an address
# (using Hardhat console against localhost)
npx hardhat console --network localhost
> const d = await deployments.get("SnagHybridErc20Module#SnagHybridErc20");
> const c = await viem.getContractAt("SnagHybridErc20", d.address);
> await c.write.setPermissions([["0x...addr"], [1]]); // RECEIVE_ONLY
> await c.read.getPermission(["0x...addr"])
```

## SnagHybridErc20 Gas Benchmarks

This project includes a gas benchmarking script for `SnagHybridErc20` that compares batch admin mint/burn vs sending one transaction per address.

Run the benchmark:

```
npx hardhat run scripts/gas-batches.ts
```

It outputs CSV lines with batch gas, the sum of gas when doing single-address txs, and savings percentages.

Results from a local Hardhat run:

```
BatchSize, BatchMintGas, BatchBurnGas, SingleMintTotalGas, SingleBurnTotalGas, MintSavings%, BurnSavings%
5, 177750, 59926, 298985, 169047, 40.55, 64.55
10, 306622, 94464, 580870, 341137, 47.21, 72.31
20, 564342, 163520, 1144640, 685317, 50.70, 76.14
50, 1337502, 370688, 2835950, 1717857, 52.84, 78.42
100, 2626270, 716102, 5656000, 3439954, 53.57, 79.18
300, 7784114, 2099977, 16933788, 10325942, 54.03, 79.66
500, 12940902, 3483008, 28211576, 17211930, 54.13, 79.76
1000, 25832878, 6940588, 56406052, 34426906, 54.20, 79.84
2000, FAILED, FAILED, 112795004, 68856858, N/A, N/A
3000, FAILED, FAILED, 169183956, 103286810, N/A, N/A
```

Observations:

- Mint savings plateau near ~54% vs N separate mints.
- Burn savings plateau near ~80% vs N separate burns.
- Very large single batches (≥2000) exceed block gas limits on HH defaults; split into multiple batches (e.g., 2×1000) to realize similar per-address savings.

Methodology:

- Uses deterministic, unique addresses to emulate “new holder” storage cost.
- Amount per address is `1` token to focus on address-count scaling.
- Compares a single batch call against the sum of N single-address calls on a fresh state.
