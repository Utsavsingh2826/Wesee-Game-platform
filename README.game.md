# Blockchain Game Integration Challenge

This project implements a 2-player Tic-Tac-Toe game with blockchain integration for token staking and payouts.

## Project Structure

- `api/index.js` - Original API endpoints from Round 1
- `api/game_integration.js` - Enhanced API with game matchmaking integration
- `game/index.html` - Frontend for the Tic-Tac-Toe game
- `contracts/` - Smart contracts for the game token economy

## Game Flow

1. **Buy Tokens**: Players purchase game tokens (GT) using USDT
2. **Matchmaking**: Players enter the matchmaking queue with a stake amount
3. **Stake**: Both players stake their tokens for the match
4. **Play**: Players take turns making moves on the Tic-Tac-Toe board
5. **Winner**: Game determines the winner
6. **Token Payout**: Winner receives the combined stake amount
7. **Blockchain Proof**: Transaction is recorded on the blockchain with verifiable proof

## Setup & Installation

### Prerequisites

- Node.js and npm
- Hardhat for blockchain development
- MetaMask wallet

### Smart Contract Deployment

1. Navigate to the contracts directory:
   ```
   cd contracts
   ```

2. Install dependencies:
   ```
   npm install
   ```

3. Compile the contracts:
   ```
   npx hardhat compile
   ```

4. Deploy contracts to your blockchain network:
   ```
   npx hardhat run scripts/deploy.js --network localhost
   ```

5. After deployment, update the contract addresses in:
   - `web/deployed-contracts.json`
   - `game/deployed-contracts.json`

### API Server Setup

1. Navigate to the API directory:
   ```
   cd api
   ```

2. Install dependencies for the game server:
   ```
   npm install --package-lock-only
   cp package.json.game package.json
   npm install
   ```

3. Create a `.env` file with your blockchain configuration:
   ```
   RPC_URL=http://localhost:8545
   PRIVATE_KEY=your_private_key
   TOKEN_STORE_CONTRACT=deployed_token_store_address
   PLAY_GAME_CONTRACT=deployed_play_game_contract_address
   GAME_TOKEN_CONTRACT=deployed_game_token_address
   PORT=3000
   ```

4. Start the API server:
   ```
   npm start
   ```

### Game Frontend

1. The game frontend is served by the API server at:
   ```
   http://localhost:3000
   ```

2. Open the URL in your browser and connect your MetaMask wallet

## Game Instructions

1. **Connect Wallet**: Click "Connect Wallet" to link your MetaMask wallet
2. **Buy Tokens**: Purchase GT tokens with USDT
3. **Play Game**: 
   - Enter a stake amount
   - Click "Find Opponent" to join matchmaking
   - Once matched, click "Stake Tokens" to stake your tokens
   - Wait for opponent to also stake
   - Play the game by clicking on the Tic-Tac-Toe board
   - Winner can click "Submit Result" to claim the prize

## Testing the Integration

1. Use two different browser windows with different MetaMask accounts to simulate two players
2. Ensure both accounts have GT tokens
3. Join matchmaking with both accounts using the same stake amount
4. Follow the game flow to verify the full integration works correctly

## Blockchain Verification

You can verify all transactions on the blockchain:
- Token purchases
- Match creation
- Stakes
- Game results and payouts

Each transaction has a transaction hash that can be looked up on a blockchain explorer.
