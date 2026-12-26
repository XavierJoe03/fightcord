// Fightcade's own preload.js does exactly this much
document.addEventListener('DOMContentLoaded', () => { const q = new URLSearchParams(location.search);
    window.__fcordSplashTimes = JSON.parse(q.get('times') || '{}'); const at = JSON.parse(q.get('apitimes') || 'null'); if (at) window.__fcordApiTimes = at; require(q.get('inject')); });
