import { mount } from 'svelte';
import './styles/base.css';
import './styles/library.css';
import './styles/player.css';
import './styles/responsive.css';
import App from './App.svelte';

export default mount(App, { target: document.body });
