// tests/helpers/settings-helper.js
// Playwright用の固定設定を読み込むためのヘルパー関数

const path = require('path');

/**
 * tests/test-settings.jsonを読み込んで返す
 * @returns {Object} テスト設定の内容
 */
function loadSettings() {
  const settingsPath = path.resolve(__dirname, '../test-settings.json');
  delete require.cache[settingsPath];
  return require(settingsPath);
}

/**
 * IDPSの設定を配列として取得
 * @returns {Array} IDP設定の配列
 */
function getIdpList() {
  const settings = loadSettings();
  return Object.entries(settings.IDPS || {}).map(([key, value]) => ({
    key,
    ...value
  }));
}

/**
 * 特定のIDPの設定を取得
 * @param {string} idpKey - IDPのキー名
 * @returns {Object|null} IDP設定またはnull
 */
function getIdpConfig(idpKey) {
  const settings = loadSettings();
  const idp = settings.IDPS?.[idpKey];
  return idp ? { key: idpKey, ...idp } : null;
}

/**
 * IDPの数を取得
 * @returns {number} IDPの数
 */
function getIdpCount() {
  const settings = loadSettings();
  return Object.keys(settings.IDPS || {}).length;
}

module.exports = {
  loadSettings,
  getIdpList,
  getIdpConfig,
  getIdpCount
};