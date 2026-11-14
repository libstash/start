import { faDotCircle } from "@fortawesome/free-solid-svg-icons";
import Fa from "solid-fa";
import { Component } from "solid-js";
import customIcon from "./icons/custom";

const FontAwesome: Component = () => {
  return (
    <>
      <Fa icon={faDotCircle} />
      <Fa icon={customIcon} />
    </>
  );
};

export default FontAwesome;
