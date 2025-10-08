import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { expect } from "chai";
import hre from "hardhat";
import { getAddress } from "viem";

describe("SnagErc20", function () {
  async function deployFixture() {
    const [deployer, other, third] = await hre.viem.getWalletClients();
    const name = "SnagToken";
    const symbol = "SNAG";

    const contract = await hre.viem.deployContract(
      "SnagHybridErc20",
      [name, symbol, getAddress(deployer.account.address), getAddress(deployer.account.address)]
    );

    const publicClient = await hre.viem.getPublicClient();

    return { contract, deployer, other, third, publicClient };
  }

  describe("Deployment", function () {
    it("grants DEFAULT_ADMIN and BALANCE_UPDATER to provided addresses", async function () {
      const { contract, deployer } = await loadFixture(deployFixture);
      const ADMIN = await contract.read.DEFAULT_ADMIN_ROLE();
      const UPDATER = await contract.read.BALANCE_UPDATER_ROLE();
      expect(
        await contract.read.hasRole([ADMIN, getAddress(deployer.account.address)])
      ).to.equal(true);
      expect(
        await contract.read.hasRole([UPDATER, getAddress(deployer.account.address)])
      ).to.equal(true);
    });

    it("reverts when admin or updater is zero address", async function () {
      const [deployer] = await hre.viem.getWalletClients();
      await expect(
        hre.viem.deployContract("SnagHybridErc20", ["A", "A", getAddress(deployer.account.address),
          getAddress("0x0000000000000000000000000000000000000000")])
      ).to.be.rejected; // custom error ZeroRoleAddress

      await expect(
        hre.viem.deployContract("SnagHybridErc20", ["A", "A",
          getAddress("0x0000000000000000000000000000000000000000"), getAddress(deployer.account.address)])
      ).to.be.rejected; // custom error ZeroRoleAddress
    });
  });

  describe("Permissions", function () {
    it("setPermissions by admin/updater only", async function () {
      const { contract, other } = await loadFixture(deployFixture);
      const asOther = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });

      await expect(
        asOther.write.setPermissions([
          [getAddress(other.account.address)],
          [1], // RECEIVE_ONLY
        ])
      ).to.be.rejected;
    });

    it("setPermissions updates getPermission and emits events", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const addrs = [getAddress(other.account.address), getAddress(third.account.address)];
      const perms = [1, 3]; // RECEIVE_ONLY, SEND_AND_RECEIVE
      const hash = await contract.write.setPermissions([addrs, perms]);
      await publicClient.waitForTransactionReceipt({ hash });

      expect(Number(await contract.read.getPermission([addrs[0]]))).to.equal(1);
      expect(Number(await contract.read.getPermission([addrs[1]]))).to.equal(3);

      const evts = await contract.getEvents.PermissionSet();
      expect(evts.length).to.equal(2);
      expect(getAddress(evts[0].args.account as `0x${string}`)).to.equal(addrs[0]);
      expect(Number(evts[0].args.permission)).to.equal(1);
    });

    it("setPermissions NONE removes and getAllPermittedAddresses updates", async function () {
      const { contract, publicClient, other } = await loadFixture(deployFixture);
      const addr = getAddress(other.account.address);
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[addr], [2]]) }); // SEND_ONLY
      let list = await contract.read.getAllPermittedAddresses();
      expect(list.map(getAddress)).to.include(addr);
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[addr], [0]]) }); // NONE -> remove
      list = await contract.read.getAllPermittedAddresses();
      expect(list.map(getAddress)).to.not.include(addr);
      expect(Number(await contract.read.getPermission([addr]))).to.equal(0);
    });

    it("setFreeTransfer admin-only and emits event", async function () {
      const { contract, publicClient, other } = await loadFixture(deployFixture);
      const asOther = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asOther.write.setFreeTransfer([true])).to.be.rejected; // onlyRole DEFAULT_ADMIN_ROLE

      const hash = await contract.write.setFreeTransfer([true]);
      await publicClient.waitForTransactionReceipt({ hash });
      expect(await contract.read.freeTransfer()).to.equal(true);
      const evts = await contract.getEvents.FreeTransferSet();
      expect(evts.length).to.be.greaterThan(0);
      expect(evts[evts.length - 1].args.enabled).to.equal(true);
    });
  });

  describe("Transfer hook (permissions)", function () {
    it("allows SEND_ONLY -> RECEIVE_ONLY", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[alice, bob], [2, 1]]) });
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });

      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asAlice.write.transfer([bob, 10n])).to.be.fulfilled;
    });

    it("allows SEND_AND_RECEIVE -> RECEIVE_ONLY", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[alice, bob], [3, 1]]) });
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });

      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asAlice.write.transfer([bob, 10n])).to.be.fulfilled;
    });

    it("allows SEND_ONLY -> SEND_AND_RECEIVE", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[alice, bob], [2, 3]]) });
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });

      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asAlice.write.transfer([bob, 10n])).to.be.fulfilled;
    });

    it("allows SEND_AND_RECEIVE -> SEND_AND_RECEIVE", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[alice, bob], [3, 3]]) });
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });

      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asAlice.write.transfer([bob, 10n])).to.be.fulfilled;
    });

    it("reverts SenderNotAllowed when sender lacks send permission", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      // alice has RECEIVE_ONLY (1), bob has RECEIVE_ONLY (1)
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[alice, bob], [1, 1]]) });
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });

      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asAlice.write.transfer([bob, 1n])).to.be.rejectedWith("SenderNotAllowed");
    });

    it("reverts SenderNotAllowed when sender has NONE", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      // Only set bob to be a receiver; alice remains NONE
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[bob], [1]]) });
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });

      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asAlice.write.transfer([bob, 1n])).to.be.rejectedWith("SenderNotAllowed");
    });

    it("reverts ReceiverNotAllowed when receiver lacks receive permission", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      // alice can send, bob is SEND_ONLY (2) so cannot receive
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[alice, bob], [2, 2]]) });
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });

      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asAlice.write.transfer([bob, 1n])).to.be.rejectedWith("ReceiverNotAllowed");
    });

    it("reverts ReceiverNotAllowed when receiver has NONE", async function () {
      const { contract, publicClient, other, deployer } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const noReceive = getAddress(deployer.account.address); // NONE by default

      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setPermissions([[alice], [2]]) }); // alice SEND_ONLY
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });

      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asAlice.write.transfer([noReceive, 1n])).to.be.rejectedWith("ReceiverNotAllowed");
    });

    it("skips checks when freeTransfer=true", async function () {
      const { contract, publicClient, deployer, other } = await loadFixture(deployFixture);
      const alice = getAddress(deployer.account.address);
      const bob = getAddress(other.account.address);
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.setFreeTransfer([true]) });
      await publicClient.waitForTransactionReceipt({ hash: await contract.write.adminMint([alice, 100n]) });
      const asAlice = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: deployer } });
      await expect(asAlice.write.transfer([bob, 5n])).to.be.fulfilled;
    });
  });

  describe("Mint/Burn API", function () {
    it("adminMint/adminBurn only by BALANCE_UPDATER_ROLE", async function () {
      const { contract, other } = await loadFixture(deployFixture);
      const asOther = await hre.viem.getContractAt("SnagHybridErc20", contract.address, { client: { wallet: other } });
      await expect(asOther.write.adminMint([getAddress(other.account.address), 1n])).to.be.rejected; // onlyRole
      await expect(asOther.write.adminBurn([getAddress(other.account.address), 1n])).to.be.rejected; // onlyRole
    });

    it("batch mints and burns with matching lengths; reverts on mismatch", async function () {
      const { contract } = await loadFixture(deployFixture);
      const to = [getAddress("0x1000000000000000000000000000000000000001"), getAddress("0x1000000000000000000000000000000000000002")];
      const amts = [10n, 20n];
      await expect(contract.write.batchAdminMint([to, amts])).to.be.fulfilled;
      await expect(contract.write.batchAdminBurn([to, amts])).to.be.fulfilled;
      await expect(contract.write.batchAdminMint([to, [1n]])).to.be.rejected;
      await expect(contract.write.batchAdminBurn([[to[0]], amts])).to.be.rejected;
    });

    it("totalSupply and balances update on mint/burn", async function () {
      const { contract } = await loadFixture(deployFixture);
      const addr = getAddress("0x2000000000000000000000000000000000000001");
      const before = await contract.read.totalSupply();
      await contract.write.adminMint([addr, 123n]);
      const afterMint = await contract.read.totalSupply();
      expect(afterMint - before).to.equal(123n);
      expect(await contract.read.balanceOf([addr])).to.equal(123n);
      await contract.write.adminBurn([addr, 23n]);
      expect(await contract.read.balanceOf([addr])).to.equal(100n);
    });
  });

  describe("Interfaces", function () {
    it("supports AccessControl interfaceId and not random", async function () {
      const { contract } = await loadFixture(deployFixture);
      expect(await contract.read.supportsInterface(["0x7965db0b" as `0x${string}`])).to.equal(true);
      expect(await contract.read.supportsInterface(["0x12345678" as `0x${string}`])).to.equal(false);
    });
  });
});
