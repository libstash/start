import { A, useLocation } from "@solidjs/router";
import styles from "../App.module.css";

export default () => {
  const location = useLocation();

  return (
    <>
      <h1 class={styles.title}>Not found</h1>
      <p class={styles.lead}>
        No route matches <code>{location.pathname}</code>. <A href="/">Back home</A>.
      </p>
    </>
  );
};
