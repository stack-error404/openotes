import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
// O GitHub Pages serve o app em /openotes/; no desenvolvimento, na raiz.
export default defineConfig(({command,isPreview})=>{const tauri=!!process.env.TAURI_ENV_PLATFORM;// no app de PC: raiz e sem service worker
const base=!tauri&&(command==='build'||isPreview)?'/openotes/':'/';return {base,plugins:[svelte(),VitePWA({disable:tauri,registerType:'autoUpdate',workbox:{globPatterns:['**/*.{js,css,html}','**/*latin*.woff2']},manifest:{name:'Openotes',short_name:'Openotes',theme_color:'#000000',background_color:'#000000',display:'standalone',start_url:base,scope:base,icons:[{src:'icons/icon-192.png',sizes:'192x192',type:'image/png'},{src:'icons/icon-512.png',sizes:'512x512',type:'image/png'}]}})]}});
