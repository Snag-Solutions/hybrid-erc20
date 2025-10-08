// This setup uses Hardhat Ignition to manage smart contract deployments.
// Learn more about it at https://hardhat.org/ignition

import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const SnagHybridErc20Module = buildModule("SnagHybridErc20Module", (m) => {
  const name = m.getParameter("name", "SnagToken");
  const symbol = m.getParameter("symbol", "SNAG");

  const defaultAdmin = m.getAccount(0);
  const balanceUpdater = defaultAdmin;

  const token = m.contract("SnagHybridErc20", [name, symbol, defaultAdmin, balanceUpdater]);

  return { token };
});

export default SnagHybridErc20Module;
