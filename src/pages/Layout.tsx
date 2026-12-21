import { A, type RouteSectionProps } from "@solidjs/router";
import styles from "../App.module.css";
import nav from "./Layout.module.css";

export default (props: RouteSectionProps) => {
  return (
    <main class={styles.app}>
      <nav class={nav.nav}>
        <A href="/" end activeClass={nav.active}>
          Home
        </A>
        <A href="/about" activeClass={nav.active}>
          About
        </A>
        <A href="/users/1" activeClass={nav.active}>
          User 1
        </A>
      </nav>
      {props.children}
    </main>
  );
};
