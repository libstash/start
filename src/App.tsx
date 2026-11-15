import type { Component } from 'solid-js';
import Comp from './Comp';

// Every file in ./features is shown below, in the order of the file names.
// To add a section, add a file there with a component as its default export; this file stays as it is.
const features = Object.values(
  import.meta.glob<{ default: Component }>('./features/*.tsx', { eager: true }),
);

const App: Component = () => {
  return (
    <>
      <h1>Hello world!!!!</h1>
      <Comp />
      {features.map((feature) => (
        <feature.default />
      ))}
    </>
  );
};

export default App;
