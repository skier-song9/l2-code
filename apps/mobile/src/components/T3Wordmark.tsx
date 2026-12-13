import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  const aspectRatio = 94.3941 / 56.96;
  return (
    <Svg
      accessibilityLabel="T3"
      height={props.height}
      width={props.height * aspectRatio}
      viewBox="21.1479 37.0000 83.1601 56.96"
    >
      <ThemedPath
        d="M21.148 37H33.05V83.72H61.259V93.96H21.148ZM90.976 49.327Q89.005 46.97 85.334 46.97Q80.311 46.97 78.494 50.718Q77.451 52.882 77.258 57.597H66.554Q66.824 50.448 69.143 46.042Q73.548 37.657 84.793 37.657Q93.681 37.657 98.937 42.584Q104.192 47.511 104.192 55.626Q104.192 61.848 100.482 66.678Q98.048 69.885 92.483 73.827L88.078 76.957Q83.943 79.894 82.417 81.208Q80.89 82.522 79.847 84.261H104.308V93.96H65.935Q66.09 87.932 68.524 82.947Q70.882 77.343 79.654 71.083Q87.266 65.635 89.508 63.277Q92.947 59.606 92.947 55.24Q92.947 51.684 90.976 49.327Z"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
