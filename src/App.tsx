import type { Component } from 'solid-js';
import Comp from './Comp';
import Dexie from './Dexie';

const App: Component = () => {
  return (
    <>
      <h1>Hello world!!!!</h1>
      <Comp />
      <Dexie />
    </>
  );
};

export default App;
