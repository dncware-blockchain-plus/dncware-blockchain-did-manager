function hideDecorativeIcons(root = document) {
    if (root instanceof Element && root.matches('i.bi')) root.setAttribute('aria-hidden', 'true');
    root.querySelectorAll('i.bi').forEach(icon => icon.setAttribute('aria-hidden', 'true'));
}

hideDecorativeIcons();

// OIDC設定を取得してログインボタンを動的生成
async function loadOIDCConfig() {
    try {
        const response = await fetch('/api/oidc-config');
        const config = await response.json();
        const { IDPS } = config;
        const idpEntries = Object.entries(IDPS);
        const instructionElement = document.getElementById('login-instruction');
        instructionElement.textContent = idpEntries.length === 1
            ? 'ログインしてください'
            : idpEntries.length > 1
                ? 'ログイン方法を選択してください'
                : 'ログイン方法が設定されていません';
        
        const loginOptionsContainer = document.getElementById('login-options');
        let loginButtons = '';
        const loginButtonVariant = idpEntries.length === 1 ? ' dnc-button--primary' : '';
        
        for (const [idpName, idpConfig] of idpEntries) {
            const displayName = idpConfig.display_name || `${idpName}でログイン`;
            const icon = idpConfig.icon || 'bi-shield-check';
            
            loginButtons += `
                <a class="login-btn dnc-button dnc-button--block${loginButtonVariant}" href="/oidc/${idpName}/login?callback=app">
                    <i class="bi ${icon}"></i>
                    ${displayName}
                </a>
            `;
        }
        
        loginOptionsContainer.innerHTML = loginButtons;
        hideDecorativeIcons(loginOptionsContainer);
        
    } catch (error) {
        console.error('OIDC設定の読み込みに失敗しました:', error);
        document.getElementById('login-options').innerHTML = `
            <div class="alert alert-danger" role="alert">
                <i class="bi bi-exclamation-triangle me-2"></i>
                ログイン方法を読み込めませんでした。
            </div>
        `;
        hideDecorativeIcons(document.getElementById('login-options'));
    }
}

// ページ読み込み時にOIDC設定を取得
document.addEventListener('DOMContentLoaded', loadOIDCConfig);