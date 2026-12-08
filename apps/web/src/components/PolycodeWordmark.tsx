import { useGT } from "gt-react";
import type { SVGProps } from "react";

/** The Polycode wordmark. A plain SVG text mark keeps it crisp at the sizes the app uses. */
export function PolycodeWordmark(props: SVGProps<SVGSVGElement>) {
  const gt = useGT();
  return (
    <svg
      aria-hidden={props["aria-label"] === undefined ? true : undefined}
      fill="currentColor"
      viewBox="0 0 104 24"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <text
        dominantBaseline="central"
        fontSize="19"
        fontWeight="650"
        letterSpacing="-0.4"
        textLength="102"
        x="0"
        y="12"
      >
        {gt`Polycode`}
      </text>
    </svg>
  );
}
