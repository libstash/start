import { A, useParams } from "@solidjs/router";
import styles from "../App.module.css";

export default () => {
  const params = useParams<{ id: string }>();
  const next = () => Number(params.id) + 1;

  return (
    <>
      <h1 class={styles.title}>User {params.id}</h1>
      <p class={styles.lead}>
        The id comes from the URL, <code>/users/:id</code>, through <code>useParams()</code>. Next:{" "}
        <A href={`/users/${next()}`}>user {next()}</A>.
      </p>
    </>
  );
};
