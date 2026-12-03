import { render } from 'preact';
import './styles/app.css';
import { App } from './ui/App';
import { createServices } from './ui/services';

render(<App services={createServices()} />, document.getElementById('app')!);
