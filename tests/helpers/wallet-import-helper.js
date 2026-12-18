// ウォレットインポート検証ヘルパー
// dncware-blockchain-nodejs-async-api.jsを使用してウォレットファイルの読み込みテストを行う

const path = require('path');
const fs = require('fs').promises;

// dncware-blockchain-nodejs-async-api.jsを動的にインポート
async function loadBlockchainAPI() {
    const apiPath = path.resolve(__dirname, '../../server/dncware-blockchain-nodejs-async-api.js');
    
    // Node.jsのrequire()を使用してAPIを読み込み
    delete require.cache[apiPath]; // キャッシュをクリア
    const api = require(apiPath);
    
    return api;
}

/**
 * ウォレットファイルを解析してメタデータを取得
 * @param {string} walletFileContent ウォレットファイルの内容（JSON文字列）
 * @returns {Promise<Object>} パースされたウォレットファイル
 */
async function parseWalletFile(walletFileContent) {
    const api = await loadBlockchainAPI();
    return await api.parseWalletFile(walletFileContent);
}

/**
 * ウォレットファイルをパスワードで復号化
 * @param {Object} walletFile パースされたウォレットファイル
 * @param {string} password パスワード
 * @returns {Promise<Object>} 復号化されたウォレット
 */
async function unlockWalletFile(walletFile, password) {
    const api = await loadBlockchainAPI();
    return await api.unlockWalletFile(walletFile, password);
}

/**
 * ウォレットファイルの完全検証
 * @param {string} walletFileContent ウォレットファイルの内容
 * @param {string} password パスワード
 * @param {Object} expectedData 期待されるデータ
 * @returns {Promise<Object>} 検証結果
 */
async function validateWalletExport(walletFileContent, password, expectedData = {}) {
    try {
        // 1. ファイル形式の検証
        const walletFile = await parseWalletFile(walletFileContent);
        
        // 2. 基本メタデータの検証
        const validationResult = {
            isValidFormat: true,
            version: walletFile.version,
            hasName: !!walletFile.name,
            hasEncryption: !!walletFile.encrypted,
            hasSalt: !!walletFile.salt,
            canUnlock: false,
            unlockedWallet: null,
            errors: []
        };

        // 3. 期待されるフィールドの確認
        if (expectedData.uid && walletFile.uid !== expectedData.uid) {
            validationResult.errors.push(`UID mismatch: expected ${expectedData.uid}, got ${walletFile.uid}`);
        }
        
        if (expectedData.did && walletFile.did !== expectedData.did) {
            validationResult.errors.push(`DID mismatch: expected ${expectedData.did}, got ${walletFile.did}`);
        }

        // 4. パスワードによる復号化テスト
        try {
            const unlockedWallet = await unlockWalletFile(walletFile, password);
            validationResult.canUnlock = true;
            validationResult.unlockedWallet = {
                address: unlockedWallet.address,
                version: unlockedWallet.version,
                hasConfig: !!unlockedWallet.config,
                hasKey: !!unlockedWallet.key
            };
            
            // アドレスの一致確認
            if (expectedData.address && unlockedWallet.address !== expectedData.address) {
                validationResult.errors.push(`Address mismatch: expected ${expectedData.address}, got ${unlockedWallet.address}`);
            }
            
        } catch (unlockError) {
            validationResult.errors.push(`Unlock failed: ${unlockError.message}`);
        }

        return validationResult;
        
    } catch (parseError) {
        return {
            isValidFormat: false,
            errors: [`Parse failed: ${parseError.message}`]
        };
    }
}

module.exports = {
    parseWalletFile,
    unlockWalletFile,
    validateWalletExport
};