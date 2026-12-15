export const THEME_KEY = 'erp:theme';

/** Runs before React hydrates, so a dark screen never flashes white (server and client safe: no 'use client'). */
export const THEME_BOOT_SCRIPT = `(function(){try{var v=localStorage.getItem('${THEME_KEY}');var d=v==='dark'||((v!=='light')&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';}catch(e){}})();`;
