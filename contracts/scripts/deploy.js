const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying contracts with the account:", deployer.address);

  // Deploy MockUSDT for testing
  const MockUSDT = await ethers.getContractFactory("MockUSDT");
  const mockUSDT = await MockUSDT.deploy();
  await mockUSDT.waitForDeployment();
  console.log("MockUSDT deployed to:", await mockUSDT.getAddress());

  // Deploy GameToken
  const GameToken = await ethers.getContractFactory("GameToken");
  const gameToken = await GameToken.deploy();
  await gameToken.waitForDeployment();
  console.log("GameToken deployed to:", await gameToken.getAddress());

  // Deploy TokenStore with conversion rate of 1:1 (1e18 means 1 USDT -> 1 GT)
  const gtPerUsdt = ethers.parseEther("1");
  const TokenStore = await ethers.getContractFactory("TokenStore");
  const tokenStore = await TokenStore.deploy(await mockUSDT.getAddress(), await gameToken.getAddress(), gtPerUsdt);
  await tokenStore.waitForDeployment();
  console.log("TokenStore deployed to:", await tokenStore.getAddress());

  // Set TokenStore in GameToken
  const tokenStoreAddress = await tokenStore.getAddress();
  await (await gameToken.setTokenStore(tokenStoreAddress)).wait();
  console.log("TokenStore set in GameToken");

  // Deploy PlayGame
  const PlayGame = await ethers.getContractFactory("PlayGame");
  const playGame = await PlayGame.deploy(await gameToken.getAddress());
  await playGame.waitForDeployment();
  console.log("PlayGame deployed to:", await playGame.getAddress());

  // For testing: Approve TokenStore to spend USDT
  const approvalAmount = ethers.parseUnits("1000", 6); // 1000 USDT
  await (await mockUSDT.approve(tokenStoreAddress, approvalAmount)).wait();
  console.log("Approved TokenStore to spend USDT");

  console.log("Deployment complete!");
  
  // Return contract addresses for easy reference
  return {
    usdt: await mockUSDT.getAddress(),
    gameToken: await gameToken.getAddress(),
    tokenStore: tokenStoreAddress,
    playGame: await playGame.getAddress()
  };
}

main()
  .then((addresses) => {
    console.log("Contract addresses:", addresses);
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
