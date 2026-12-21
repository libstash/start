import styles from "../App.module.css";

export default () => {
  return (
    <>
      <h1 class={styles.title}>About</h1>
      <p class={styles.lead}>
        A page of its own, at <code>/about</code>. Its route is in <code>src/routes.ts</code>, its code in{" "}
        <code>src/pages/About.tsx</code>.
      </p>
    </>
  );
};
