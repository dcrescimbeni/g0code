import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function G0Mark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return (
    <Svg accessibilityLabel="g0" height={props.height} width={props.height} viewBox="0 0 100 100">
      <ThemedPath
        d="M46 3H89V60C89 86 72 98 48 98H20V80H49Q70 80 70 64V62Q62 68 46 68C25 68 11 55 11 36C11 16 25 3 46 3ZM49 20Q30 20 30 36C30 58 70 58 70 36V20ZM27.55 47.04L66.55 13.04L73.45 20.96L34.45 54.96Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
