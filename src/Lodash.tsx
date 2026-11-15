import { shuffle, sum } from "lodash-es";
import { createSignal } from "solid-js";

export default () => {
  const [numbers, setNumbers] = createSignal([1, 2, 3, 4, 5]);

  return (
    <section>
      <h2>Lodash</h2>
      <p>Numbers: {numbers().join(", ")}</p>
      <p>Sum: {sum(numbers())}</p>
      <button onClick={() => setNumbers((prev) => shuffle(prev))}>Shuffle</button>
    </section>
  );
};
