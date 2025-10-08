import hre from "hardhat";

async function main() {
  const [deployer] = await hre.viem.getWalletClients();
  const publicClient = await hre.viem.getPublicClient();

  const name = "SnagToken";
  const symbol = "SNAG";
  const admin = deployer.account.address as `0x${string}`;
  const updater = admin;

  const token = await hre.viem.deployContract("SnagHybridErc20", [name, symbol, admin, updater]);

  const batchSizes = [5, 10, 20, 50, 100, 300, 500, 1000, 2000, 3000];

  const makeAddrs = (start: number, n: number): `0x${string}`[] =>
    Array.from({ length: n }, (_, i) =>
      ("0x" + (start + i + 1).toString(16).padStart(40, "0")) as `0x${string}`
    );

  console.log(`Deployed ${name} at ${token.address}`);
  console.log(
    [
      "BatchSize",
      "BatchMintGas",
      "BatchBurnGas",
      "SingleMintTotalGas",
      "SingleBurnTotalGas",
      "MintSavings%",
      "BurnSavings%",
    ].join(", ")
  );

  let addrCursor = 0;

  for (const n of batchSizes) {
    const addrsBatch = makeAddrs(addrCursor, n);
    addrCursor += n;
    const amts = Array.from({ length: n }, () => 1n);

    let batchMintGas: bigint | "FAILED" = 0n;
    let batchBurnGas: bigint | "FAILED" = 0n;

    try {
      const mintHash = await token.write.batchAdminMint([addrsBatch, amts]);
      const mintRcpt = await publicClient.waitForTransactionReceipt({ hash: mintHash });
      batchMintGas = mintRcpt.gasUsed;
      const burnHash = await token.write.batchAdminBurn([addrsBatch, amts]);
      const burnRcpt = await publicClient.waitForTransactionReceipt({ hash: burnHash });
      batchBurnGas = burnRcpt.gasUsed;
    } catch {
      batchMintGas = "FAILED";
      batchBurnGas = "FAILED";
    }

    // Use a disjoint set of addresses for single operations to ensure the same storage-cost profile
    const addrsSingle = makeAddrs(addrCursor, n);
    addrCursor += n;

    let singleMintTotal = 0n;
    for (const a of addrsSingle) {
      const h = await token.write.adminMint([a, 1n]);
      const r = await publicClient.waitForTransactionReceipt({ hash: h });
      singleMintTotal += r.gasUsed;
    }
    let singleBurnTotal = 0n;
    for (const a of addrsSingle) {
      const h = await token.write.adminBurn([a, 1n]);
      const r = await publicClient.waitForTransactionReceipt({ hash: h });
      singleBurnTotal += r.gasUsed;
    }

    const fmt = (v: bigint | "FAILED") => (v === "FAILED" ? "FAILED" : v.toString());

    const mintSavings =
      batchMintGas === "FAILED"
        ? "N/A"
        : ((1 - Number(batchMintGas) / Number(singleMintTotal)) * 100).toFixed(2);
    const burnSavings =
      batchBurnGas === "FAILED"
        ? "N/A"
        : ((1 - Number(batchBurnGas) / Number(singleBurnTotal)) * 100).toFixed(2);

    console.log(
      [
        n,
        fmt(batchMintGas),
        fmt(batchBurnGas),
        singleMintTotal.toString(),
        singleBurnTotal.toString(),
        mintSavings,
        burnSavings,
      ].join(", ")
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
