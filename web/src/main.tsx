import { render } from 'preact';

function App() {
  return (
    <main>
      <h1>slot cart art</h1>
      <p>Cartridge images for your GB, GBC and GBA ROMs, made in your browser.</p>
    </main>
  );
}

render(<App />, document.getElementById('app')!);
