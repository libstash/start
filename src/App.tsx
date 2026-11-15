import { lazy, type Component } from 'solid-js';
import Feature from './Feature';
import styles from './App.module.css';

const features = Object.entries(
  import.meta.glob<{ default: Component }>('./features/*.tsx'),
).map(([path, load]) => ({
  file: path.slice(path.lastIndexOf('/') + 1, -'.tsx'.length),
  Component: lazy(load),
}));

const App: Component = () => {
  return (
    <main class={styles.app}>
      <h1 class={styles.header}>Hello world!</h1>
      <div class={styles.features}>
        {features.map(({ file, Component }) => (
          <Feature file={file}>
            <Component />
          </Feature>
        ))}
      </div>
    </main>
  );
};

export default App;
