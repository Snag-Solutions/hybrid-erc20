import { loadFixture } from "@nomicfoundation/hardhat-toolbox-viem/network-helpers";
import { expect } from "chai";
import hre from "hardhat";
import { getAddress } from "viem";

describe("SnagHybridERC1155", function () {
  async function deployFixture() {
    const [deployer, other, third] = await hre.viem.getWalletClients();
    const baseURI = "https://api.snag.solutions/metadata/";

    const contract = await hre.viem.deployContract("SnagHybridERC1155", [
      baseURI,
      getAddress(deployer.account.address), // defaultAdmin
      getAddress(deployer.account.address), // balanceUpdater
      getAddress(deployer.account.address), // uriSetter
    ]);

    const publicClient = await hre.viem.getPublicClient();

    return { contract, deployer, other, third, publicClient, baseURI };
  }

  describe("Deployment", function () {
    it("grants DEFAULT_ADMIN, BALLANCE_UPDATER_ROLE, and URI_SETTER_ROLE to provided addresses", async function () {
      const { contract, deployer } = await loadFixture(deployFixture);
      const ADMIN = await contract.read.DEFAULT_ADMIN_ROLE();
      const UPDATER = await contract.read.BALLANCE_UPDATER_ROLE();
      const URI_SETTER = await contract.read.URI_SETTER_ROLE();

      expect(
        await contract.read.hasRole([ADMIN, getAddress(deployer.account.address)])
      ).to.equal(true);
      expect(
        await contract.read.hasRole([UPDATER, getAddress(deployer.account.address)])
      ).to.equal(true);
      expect(
        await contract.read.hasRole([URI_SETTER, getAddress(deployer.account.address)])
      ).to.equal(true);
    });
  });

  describe("URI Management", function () {
    it("setURI only by URI_SETTER_ROLE", async function () {
      const { contract, other } = await loadFixture(deployFixture);
      const asOther = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: other },
      });

      await expect(asOther.write.setURI(["https://new.uri/"])).to.be.rejected;
    });

    it("setURI updates uri", async function () {
      const { contract, publicClient } = await loadFixture(deployFixture);
      const newURI = "https://new.uri/{id}.json";
      const hash = await contract.write.setURI([newURI]);
      await publicClient.waitForTransactionReceipt({ hash });

      // URI function returns the base URI with token id replacement
      expect(await contract.read.uri([1n])).to.equal(newURI);
    });
  });

  describe("Permissions", function () {
    it("setPermissions by admin/updater only", async function () {
      const { contract, other } = await loadFixture(deployFixture);
      const asOther = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: other },
      });

      await expect(
        asOther.write.setPermissions([
          [getAddress(other.account.address)],
          [1], // RECEIVE_ONLY
        ])
      ).to.be.rejected;
    });

    it("setPermissions updates getPermission", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const addrs = [getAddress(other.account.address), getAddress(third.account.address)];
      const perms = [1, 3]; // RECEIVE_ONLY, SEND_AND_RECEIVE

      const hash = await contract.write.setPermissions([addrs, perms]);
      await publicClient.waitForTransactionReceipt({ hash });

      expect(Number(await contract.read.getPermission([addrs[0]]))).to.equal(1);
      expect(Number(await contract.read.getPermission([addrs[1]]))).to.equal(3);
    });

    it("setPermissions NONE removes and getAllPermittedAddresses updates", async function () {
      const { contract, publicClient, other } = await loadFixture(deployFixture);
      const addr = getAddress(other.account.address);

      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.setPermissions([[addr], [2]]),
      }); // SEND_ONLY

      let list = await contract.read.getAllPermittedAddresses();
      expect(list.map(getAddress)).to.include(addr);

      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.setPermissions([[addr], [0]]),
      }); // NONE -> remove

      list = await contract.read.getAllPermittedAddresses();
      expect(list.map(getAddress)).to.not.include(addr);
      expect(Number(await contract.read.getPermission([addr]))).to.equal(0);
    });

    it("setFreeTransfer admin-only", async function () {
      const { contract, publicClient, other } = await loadFixture(deployFixture);
      const asOther = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: other },
      });

      await expect(asOther.write.setFreeTransfer([true])).to.be.rejected;

      const hash = await contract.write.setFreeTransfer([true]);
      await publicClient.waitForTransactionReceipt({ hash });
      expect(await contract.read.freeTransfer()).to.equal(true);
    });
  });

  describe("Transfer hook (permissions)", function () {
    it("allows SEND_ONLY -> RECEIVE_ONLY", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.setPermissions([[alice, bob], [2, 1]]),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.mint([alice, 1n, 100n, "0x"]),
      });

      const asAlice = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: other },
      });
      await expect(asAlice.write.safeTransferFrom([alice, bob, 1n, 10n, "0x"])).to.be.fulfilled;
    });

    it("allows SEND_AND_RECEIVE -> RECEIVE_ONLY", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.setPermissions([[alice, bob], [3, 1]]),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.mint([alice, 1n, 100n, "0x"]),
      });

      const asAlice = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: other },
      });
      await expect(asAlice.write.safeTransferFrom([alice, bob, 1n, 10n, "0x"])).to.be.fulfilled;
    });

    it("reverts when sender lacks send permission", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      // alice has RECEIVE_ONLY (1), bob has RECEIVE_ONLY (1)
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.setPermissions([[alice, bob], [1, 1]]),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.mint([alice, 1n, 100n, "0x"]),
      });

      const asAlice = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: other },
      });
      await expect(asAlice.write.safeTransferFrom([alice, bob, 1n, 1n, "0x"])).to.be.rejectedWith(
        "Sender not allowed to send"
      );
    });

    it("reverts when receiver lacks receive permission", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const alice = getAddress(other.account.address);
      const bob = getAddress(third.account.address);

      // alice can send (2), bob is SEND_ONLY (2) so cannot receive
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.setPermissions([[alice, bob], [2, 2]]),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.mint([alice, 1n, 100n, "0x"]),
      });

      const asAlice = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: other },
      });
      await expect(asAlice.write.safeTransferFrom([alice, bob, 1n, 1n, "0x"])).to.be.rejectedWith(
        "Receiver not allowed to receive"
      );
    });

    it("skips checks when freeTransfer=true", async function () {
      const { contract, publicClient, deployer, other } = await loadFixture(deployFixture);
      const alice = getAddress(deployer.account.address);
      const bob = getAddress(other.account.address);

      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.setFreeTransfer([true]),
      });
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.mint([alice, 1n, 100n, "0x"]),
      });

      const asAlice = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: deployer },
      });
      await expect(asAlice.write.safeTransferFrom([alice, bob, 1n, 5n, "0x"])).to.be.fulfilled;
    });
  });

  describe("Mint/Burn API", function () {
    it("mint only by BALLANCE_UPDATER_ROLE", async function () {
      const { contract, other } = await loadFixture(deployFixture);
      const asOther = await hre.viem.getContractAt("SnagHybridERC1155", contract.address, {
        client: { wallet: other },
      });
      await expect(
        asOther.write.mint([getAddress(other.account.address), 1n, 100n, "0x"])
      ).to.be.rejected;
    });

    it("mint updates balance and totalSupply", async function () {
      const { contract, publicClient, other } = await loadFixture(deployFixture);
      const addr = getAddress(other.account.address);

      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.mint([addr, 1n, 100n, "0x"]),
      });

      expect(await contract.read.balanceOf([addr, 1n])).to.equal(100n);
      expect(await contract.read.totalSupply([1n])).to.equal(100n);
    });

    it("mintBatch mints multiple token ids to one address", async function () {
      const { contract, publicClient, other } = await loadFixture(deployFixture);
      const addr = getAddress(other.account.address);

      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.mintBatch([addr, [1n, 2n, 3n], [10n, 20n, 30n], "0x"]),
      });

      expect(await contract.read.balanceOf([addr, 1n])).to.equal(10n);
      expect(await contract.read.balanceOf([addr, 2n])).to.equal(20n);
      expect(await contract.read.balanceOf([addr, 3n])).to.equal(30n);
    });

    it("batchMintTo mints single token id to multiple addresses", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const addr1 = getAddress(other.account.address);
      const addr2 = getAddress(third.account.address);

      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.batchMintTo([[addr1, addr2], 1n, [50n, 75n], "0x"]),
      });

      expect(await contract.read.balanceOf([addr1, 1n])).to.equal(50n);
      expect(await contract.read.balanceOf([addr2, 1n])).to.equal(75n);
    });

    it("batchBurnFrom burns from multiple addresses", async function () {
      const { contract, publicClient, other, third } = await loadFixture(deployFixture);
      const addr1 = getAddress(other.account.address);
      const addr2 = getAddress(third.account.address);

      // First mint
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.batchMintTo([[addr1, addr2], 1n, [100n, 100n], "0x"]),
      });

      // Then burn
      await publicClient.waitForTransactionReceipt({
        hash: await contract.write.batchBurnFrom([[addr1, addr2], 1n, [25n, 50n]]),
      });

      expect(await contract.read.balanceOf([addr1, 1n])).to.equal(75n);
      expect(await contract.read.balanceOf([addr2, 1n])).to.equal(50n);
    });

    it("batchMintTo reverts on length mismatch", async function () {
      const { contract, other } = await loadFixture(deployFixture);
      const addr = getAddress(other.account.address);

      await expect(
        contract.write.batchMintTo([[addr], 1n, [10n, 20n], "0x"])
      ).to.be.rejectedWith("Length mismatch");
    });

    it("batchBurnFrom reverts on length mismatch", async function () {
      const { contract, other } = await loadFixture(deployFixture);
      const addr = getAddress(other.account.address);

      await expect(
        contract.write.batchBurnFrom([[addr], 1n, [10n, 20n]])
      ).to.be.rejectedWith("Length mismatch");
    });
  });

  describe("Interfaces", function () {
    it("supports ERC1155 and AccessControl interfaces", async function () {
      const { contract } = await loadFixture(deployFixture);
      // ERC1155 interfaceId
      expect(await contract.read.supportsInterface(["0xd9b67a26" as `0x${string}`])).to.equal(true);
      // AccessControl interfaceId
      expect(await contract.read.supportsInterface(["0x7965db0b" as `0x${string}`])).to.equal(true);
      // Random interfaceId
      expect(await contract.read.supportsInterface(["0x12345678" as `0x${string}`])).to.equal(false);
    });
  });
});
