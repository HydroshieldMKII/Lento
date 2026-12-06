import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';

// App has no wrapper element: its sidebar, main and player are the body grid's children.
export default mount(App, { target: document.body });
