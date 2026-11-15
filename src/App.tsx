import type { Component } from 'solid-js';
import Comp from './Comp';
import Lodash from './Lodash';

const App: Component = () => {
  return (
    <>
      <h1>Hello world!!!!</h1>
      <Comp />
      <Lodash />
    </>
  );
};

export default App;
