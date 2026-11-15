import type { Component } from 'solid-js';
import Comp from './Comp';
import Favicon from './Favicon';

const App: Component = () => {
  return (
    <>
      <h1>Hello world!!!!</h1>
      <Comp />
      <Favicon />
    </>
  );
};

export default App;
