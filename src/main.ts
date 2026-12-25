import { mount } from 'svelte';
import App from './App.svelte';
import '@fontsource-variable/inter';
import './styles/themes.css';
import './styles/app.css';
mount(App,{target:document.getElementById('app')!});
