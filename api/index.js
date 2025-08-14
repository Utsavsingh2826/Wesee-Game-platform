require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { ethers } = require('ethers');
const path = require('path');

// Since we don't have the compiled artifacts yet, let's use minimal ABIs
const TokenStoreABI = [
  "function buy(uint256 usdtAmount) external",
  "event Purchase(address indexed buyer, uint256 usdtAmount, uint256 gtOut)"
];
const PlayGameABI = [
  "function createMatch(bytes32 matchId, address p1, address p2, uint256 stake) external",
  "function stake(bytes32 matchId) external",
  "function commitResult(bytes32 matchId, address winner) external",
  "function matches(bytes32) view returns (address, address, uint256, uint8, uint256, bool, bool)",
  "event MatchCreated(bytes32 indexed matchId, address player1, address player2, uint256 stake)",
  "event Staked(bytes32 indexed matchId, address player, uint256 amount)",
  "event Settled(bytes32 indexed matchId, address winner, uint256 payout)"
];
const GameTokenABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function mint(address to, uint256 amount) external"
];

// Initialize Express app
const app = express();
app.use(cors());
app.use(express.json());

// Setup ethers provider and wallet
const provider = new ethers.providers.JsonRpcProvider(process.env.RPC_URL);
const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider);

// Contract instances
const tokenStoreContract = new ethers.Contract(
  process.env.TOKEN_STORE_CONTRACT,
  TokenStoreABI,
  wallet
);

const playGameContract = new ethers.Contract(
  process.env.PLAY_GAME_CONTRACT,
  PlayGameABI,
  wallet
);

const gameTokenContract = new ethers.Contract(
  process.env.GAME_TOKEN_CONTRACT,
  GameTokenABI,
  wallet
);

// Endpoint to purchase GT with USDT
app.get('/purchase', async (req, res) => {
  try {
    const { amount } = req.query;
    
    if (!amount || isNaN(amount) || parseFloat(amount) <= 0) {
      return res.status(400).json({ error: 'Invalid amount' });
    }
    
    // Convert amount to USDT units (6 decimals)
    const usdtAmount = ethers.utils.parseUnits(amount, 6);
    
    // Call buy function on TokenStore contract
    const tx = await tokenStoreContract.buy(usdtAmount);
    const receipt = await tx.wait();
    
    // Find Purchase event in the transaction receipt
    const event = receipt.events.find(e => e.event === 'Purchase');
    
    res.json({
      success: true,
      transaction: tx.hash,
      event: event ? {
        buyer: event.args.buyer,
        usdtAmount: ethers.utils.formatUnits(event.args.usdtAmount, 6),
        gtOut: ethers.utils.formatEther(event.args.gtOut)
      } : null
    });
  } catch (error) {
    console.error('Purchase error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Endpoint to create a match
app.post('/match/start', async (req, res) => {
  try {
    const { player1, player2, stake } = req.body;
    
    if (!player1 || !player2 || !stake || isNaN(stake) || parseFloat(stake) <= 0) {
      return res.status(400).json({ error: 'Invalid parameters' });
    }
    
    // Generate a unique match ID (keccak256 hash of players + timestamp)
    const timestamp = Date.now().toString();
    const matchId = ethers.utils.keccak256(
      ethers.utils.defaultAbiCoder.encode(
        ['address', 'address', 'string'],
        [player1, player2, timestamp]
      )
    );
    
    // Convert stake to GT units (18 decimals)
    const stakeAmount = ethers.utils.parseEther(stake);
    
    // Call createMatch on PlayGame contract
    const tx = await playGameContract.createMatch(matchId, player1, player2, stakeAmount);
    const receipt = await tx.wait();
    
    // Find MatchCreated event in the transaction receipt
    const event = receipt.events.find(e => e.event === 'MatchCreated');
    
    res.json({
      success: true,
      transaction: tx.hash,
      matchId: matchId,
      player1,
      player2,
      stake: ethers.utils.formatEther(stakeAmount),
      event: event ? {
        matchId: event.args.matchId,
        player1: event.args.player1,
        player2: event.args.player2,
        stake: ethers.utils.formatEther(event.args.stake)
      } : null
    });
  } catch (error) {
    console.error('Match creation error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Endpoint to submit match result
app.post('/match/result', async (req, res) => {
  try {
    const { matchId, winner } = req.body;
    
    if (!matchId || !winner) {
      return res.status(400).json({ error: 'Missing matchId or winner address' });
    }
    
    // Call commitResult on PlayGame contract
    const tx = await playGameContract.commitResult(matchId, winner);
    const receipt = await tx.wait();
    
    // Find Settled event in the transaction receipt
    const event = receipt.events.find(e => e.event === 'Settled');
    
    res.json({
      success: true,
      transaction: tx.hash,
      matchId,
      winner,
      event: event ? {
        matchId: event.args.matchId,
        winner: event.args.winner,
        payout: ethers.utils.formatEther(event.args.payout)
      } : null
    });
  } catch (error) {
    console.error('Result submission error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Helper endpoint to get match details
app.get('/match/:matchId', async (req, res) => {
  try {
    const { matchId } = req.params;
    
    if (!matchId) {
      return res.status(400).json({ error: 'Missing matchId' });
    }
    
    // Get match details from the PlayGame contract
    const match = await playGameContract.matches(matchId);
    
    res.json({
      success: true,
      match: {
        player1: match.player1,
        player2: match.player2,
        stake: ethers.utils.formatEther(match.stake),
        status: ['CREATED', 'STAKED', 'SETTLED', 'REFUNDED'][match.status],
        startTime: match.startTime.toString(),
        player1Staked: match.player1Staked,
        player2Staked: match.player2Staked
      }
    });
  } catch (error) {
    console.error('Match details error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Start the server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
