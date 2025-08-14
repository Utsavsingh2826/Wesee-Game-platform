require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const socketIO = require('socket.io');
const { ethers } = require('ethers');
const path = require('path');

// ABIs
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
app.use(express.static(path.join(__dirname, '../game')));

// Create HTTP server and attach Socket.IO
const server = http.createServer(app);
const io = socketIO(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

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

// Matchmaking queue and active games
const waitingPlayers = []; // Players waiting for a match
const activeMatches = {}; // Active matches by matchId
const playerToMatch = {}; // Maps player address to their active matchId

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('New client connected', socket.id);
  
  // Player joining matchmaking queue
  socket.on('join_matchmaking', async (data) => {
    try {
      const { playerAddress, stake } = data;
      
      if (!playerAddress || !ethers.utils.isAddress(playerAddress)) {
        socket.emit('error', { message: 'Invalid player address' });
        return;
      }
      
      if (!stake || isNaN(stake) || parseFloat(stake) <= 0) {
        socket.emit('error', { message: 'Invalid stake amount' });
        return;
      }
      
      // Check if player already has an active match
      if (playerToMatch[playerAddress]) {
        socket.emit('error', { message: 'You already have an active match' });
        return;
      }
      
      // Check if player has sufficient GT balance
      const balance = await gameTokenContract.balanceOf(playerAddress);
      const stakeAmount = ethers.utils.parseEther(stake.toString());
      
      if (balance.lt(stakeAmount)) {
        socket.emit('error', { message: 'Insufficient GT balance for staking' });
        return;
      }
      
      // Associate socket with this player address
      socket.playerAddress = playerAddress;
      socket.stakeAmount = stakeAmount;
      
      console.log(`Player ${playerAddress} joining matchmaking with stake ${stake} GT`);
      
      // Check if there's another player waiting
      if (waitingPlayers.length > 0) {
        // Find a compatible opponent (with same stake amount)
        const opponentIndex = waitingPlayers.findIndex(
          player => player.stakeAmount.eq(stakeAmount) && 
                   player.playerAddress !== playerAddress
        );
        
        if (opponentIndex !== -1) {
          // Found a match!
          const opponent = waitingPlayers.splice(opponentIndex, 1)[0];
          const opponentSocket = opponent.socket;
          
          // Create the match
          createGameMatch(socket, opponentSocket, playerAddress, opponent.playerAddress, stakeAmount);
        } else {
          // No compatible opponent, add to waiting queue
          waitingPlayers.push({
            socket,
            playerAddress,
            stakeAmount
          });
          socket.emit('waiting_for_opponent', { 
            message: 'Waiting for an opponent with matching stake...',
            stake
          });
        }
      } else {
        // No players waiting, add to queue
        waitingPlayers.push({
          socket,
          playerAddress,
          stakeAmount
        });
        socket.emit('waiting_for_opponent', { 
          message: 'Waiting for an opponent...',
          stake
        });
      }
    } catch (error) {
      console.error('Matchmaking error:', error);
      socket.emit('error', { message: error.message });
    }
  });
  
  // Player canceling matchmaking
  socket.on('cancel_matchmaking', () => {
    const playerIndex = waitingPlayers.findIndex(p => p.socket.id === socket.id);
    if (playerIndex !== -1) {
      waitingPlayers.splice(playerIndex, 1);
      socket.emit('matchmaking_canceled', { message: 'Matchmaking canceled' });
    }
  });
  
  // Player staking for a match
  socket.on('stake_match', async (data) => {
    try {
      const { matchId, tx_hash } = data;
      
      if (!matchId || !tx_hash) {
        socket.emit('error', { message: 'Invalid matchId or transaction hash' });
        return;
      }
      
      if (!activeMatches[matchId]) {
        socket.emit('error', { message: 'Match not found' });
        return;
      }
      
      const match = activeMatches[matchId];
      
      // Verify staking transaction
      const receipt = await provider.getTransactionReceipt(tx_hash);
      if (!receipt || receipt.status !== 1) {
        socket.emit('error', { message: 'Invalid transaction or transaction failed' });
        return;
      }
      
      // Update match state to reflect staking
      if (socket.playerAddress === match.player1) {
        match.player1Staked = true;
        io.to(match.matchRoom).emit('player_staked', { 
          player: match.player1,
          matchId
        });
      } else if (socket.playerAddress === match.player2) {
        match.player2Staked = true;
        io.to(match.matchRoom).emit('player_staked', { 
          player: match.player2,
          matchId
        });
      }
      
      // Check if both players have staked
      if (match.player1Staked && match.player2Staked) {
        // Both players have staked, start the game
        match.status = 'READY';
        io.to(match.matchRoom).emit('game_ready', { 
          matchId,
          player1: match.player1,
          player2: match.player2,
          stake: ethers.utils.formatEther(match.stake)
        });
      }
    } catch (error) {
      console.error('Staking error:', error);
      socket.emit('error', { message: error.message });
    }
  });
  
  // Game actions (for a simple game, this could be moves)
  socket.on('game_action', (data) => {
    try {
      const { matchId, action } = data;
      
      if (!matchId || !activeMatches[matchId]) {
        socket.emit('error', { message: 'Invalid matchId or match not found' });
        return;
      }
      
      const match = activeMatches[matchId];
      
      // Make sure game is in progress
      if (match.status !== 'READY' && match.status !== 'IN_PROGRESS') {
        socket.emit('error', { message: 'Game not in progress' });
        return;
      }
      
      // Update game status if first move
      if (match.status === 'READY') {
        match.status = 'IN_PROGRESS';
      }
      
      // Forward the action to the opponent
      io.to(match.matchRoom).emit('opponent_action', {
        player: socket.playerAddress,
        action
      });
      
      // Store game state/moves if needed
      if (!match.moves) match.moves = [];
      match.moves.push({
        player: socket.playerAddress,
        action,
        timestamp: Date.now()
      });
    } catch (error) {
      console.error('Game action error:', error);
      socket.emit('error', { message: error.message });
    }
  });
  
  // Game result submission
  socket.on('submit_result', async (data) => {
    try {
      const { matchId, winner } = data;
      
      if (!matchId || !winner || !ethers.utils.isAddress(winner)) {
        socket.emit('error', { message: 'Invalid matchId or winner address' });
        return;
      }
      
      if (!activeMatches[matchId]) {
        socket.emit('error', { message: 'Match not found' });
        return;
      }
      
      const match = activeMatches[matchId];
      
      // Verify that the winner is one of the players
      if (winner !== match.player1 && winner !== match.player2) {
        socket.emit('error', { message: 'Winner must be one of the players' });
        return;
      }
      
      // Only allow result submission if both players have staked
      if (!match.player1Staked || !match.player2Staked) {
        socket.emit('error', { message: 'Both players must stake before result can be submitted' });
        return;
      }
      
      // Call the API to submit the result
      const response = await fetch(`http://localhost:${process.env.PORT || 3000}/match/result`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          matchId,
          winner
        })
      });
      
      const result = await response.json();
      
      if (result.success) {
        // Update match status
        match.status = 'SETTLED';
        match.winner = winner;
        match.payout = result.event?.payout || ethers.utils.formatEther(match.stake.mul(2));
        
        // Notify both players
        io.to(match.matchRoom).emit('game_result', {
          matchId,
          winner,
          payout: match.payout,
          transaction: result.transaction
        });
        
        // Cleanup - remove match after a delay
        setTimeout(() => {
          // Remove player mappings
          delete playerToMatch[match.player1];
          delete playerToMatch[match.player2];
          // Remove match
          delete activeMatches[matchId];
        }, 5 * 60 * 1000); // 5 minutes
      } else {
        socket.emit('error', { message: result.error || 'Failed to submit result' });
      }
    } catch (error) {
      console.error('Result submission error:', error);
      socket.emit('error', { message: error.message });
    }
  });
  
  // Disconnect handling
  socket.on('disconnect', () => {
    console.log('Client disconnected', socket.id);
    
    // Remove from waiting queue if present
    const playerIndex = waitingPlayers.findIndex(p => p.socket.id === socket.id);
    if (playerIndex !== -1) {
      waitingPlayers.splice(playerIndex, 1);
    }
    
    // Handle active match disconnection
    if (socket.playerAddress && playerToMatch[socket.playerAddress]) {
      const matchId = playerToMatch[socket.playerAddress];
      const match = activeMatches[matchId];
      
      if (match && match.status !== 'SETTLED') {
        // Notify the other player
        io.to(match.matchRoom).emit('opponent_disconnected', {
          player: socket.playerAddress
        });
        
        // If match is not staked yet, we can clean it up
        if (match.status === 'CREATED') {
          delete playerToMatch[match.player1];
          delete playerToMatch[match.player2];
          delete activeMatches[matchId];
        }
        // If match is staked, it will be handled by the timeout mechanism in the smart contract
      }
    }
  });
});

// Helper function to create a match between two players
async function createGameMatch(socket1, socket2, player1, player2, stakeAmount) {
  try {
    // Generate a unique match ID
    const timestamp = Date.now().toString();
    const matchId = ethers.utils.keccak256(
      ethers.utils.defaultAbiCoder.encode(
        ['address', 'address', 'string'],
        [player1, player2, timestamp]
      )
    );
    
    // Create a room for this match
    const matchRoom = `match_${matchId}`;
    socket1.join(matchRoom);
    socket2.join(matchRoom);
    
    // Call API to create the match on the blockchain
    const response = await fetch(`http://localhost:${process.env.PORT || 3000}/match/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        player1,
        player2,
        stake: ethers.utils.formatEther(stakeAmount)
      })
    });
    
    const data = await response.json();
    
    if (data.success) {
      // Store match details
      activeMatches[matchId] = {
        matchId,
        player1,
        player2,
        stake: stakeAmount,
        status: 'CREATED',
        player1Staked: false,
        player2Staked: false,
        startTime: Date.now(),
        matchRoom
      };
      
      // Map players to this match
      playerToMatch[player1] = matchId;
      playerToMatch[player2] = matchId;
      
      // Notify both players
      io.to(matchRoom).emit('match_created', {
        matchId,
        player1,
        player2,
        stake: ethers.utils.formatEther(stakeAmount),
        transaction: data.transaction
      });
    } else {
      // Handle error
      socket1.emit('error', { message: data.error || 'Failed to create match' });
      socket2.emit('error', { message: data.error || 'Failed to create match' });
    }
  } catch (error) {
    console.error('Match creation error:', error);
    socket1.emit('error', { message: error.message });
    socket2.emit('error', { message: error.message });
  }
}

// Re-export the original API endpoints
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
        player1: match[0],
        player2: match[1],
        stake: ethers.utils.formatEther(match[2]),
        status: ['CREATED', 'STAKED', 'SETTLED', 'REFUNDED'][match[3]],
        startTime: match[4].toString(),
        player1Staked: match[5],
        player2Staked: match[6]
      }
    });
  } catch (error) {
    console.error('Match details error:', error);
    res.status(500).json({ error: error.message });
  }
});

// API to get active matches for a player
app.get('/player/:address/matches', (req, res) => {
  try {
    const { address } = req.params;
    
    if (!address || !ethers.utils.isAddress(address)) {
      return res.status(400).json({ error: 'Invalid player address' });
    }
    
    const matchId = playerToMatch[address];
    if (!matchId || !activeMatches[matchId]) {
      return res.json({
        success: true,
        activeMatch: null
      });
    }
    
    const match = activeMatches[matchId];
    res.json({
      success: true,
      activeMatch: {
        matchId: match.matchId,
        player1: match.player1,
        player2: match.player2,
        stake: ethers.utils.formatEther(match.stake),
        status: match.status,
        player1Staked: match.player1Staked,
        player2Staked: match.player2Staked,
        startTime: match.startTime
      }
    });
  } catch (error) {
    console.error('Player matches error:', error);
    res.status(500).json({ error: error.message });
  }
});

// API to get matchmaking status
app.get('/matchmaking/status', (req, res) => {
  try {
    res.json({
      success: true,
      waitingPlayers: waitingPlayers.length,
      activeMatches: Object.keys(activeMatches).length
    });
  } catch (error) {
    console.error('Matchmaking status error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Start the server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`WebSocket server is active`);
});
