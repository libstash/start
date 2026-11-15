import { ErrorBoundary, type Component, type ParentComponent } from 'solid-js';
import styles from './Feature.module.css';

export const Name: ParentComponent = (props) => {
  return <h2 class={styles.name}>{props.children}</h2>;
};

const statuses = {
  working: { label: 'Working', class: styles.working },
  pending: { label: 'Checking', class: styles.pending },
  error: { label: 'Failed', class: styles.error },
};

export const Status: Component<{ state?: keyof typeof statuses }> = (props) => {
  const status = () => statuses[props.state ?? 'working'];

  return <span class={`${styles.status} ${status().class}`}>{status().label}</span>;
};

const Feature: ParentComponent<{ file: string }> = (props) => {
  return (
    <section class={styles.feature}>
      <ErrorBoundary
        fallback={(error) => (
          <>
            <Name>{props.file}</Name>
            <Status state="error" />
            <p>{String(error?.message ?? error)}</p>
          </>
        )}
      >
        {props.children}
      </ErrorBoundary>
    </section>
  );
};

export default Feature;
