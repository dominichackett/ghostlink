import * as RadixVisuallyHidden from "@radix-ui/react-visually-hidden";
import type { ComponentPropsWithoutRef } from "react";

/**
 * Content for assistive technology only: it takes no space and shows nothing, so it changes no layout or snapshot.
 * Use `asChild` to hide an existing element such as a heading (Req 49.1).
 */
export function VisuallyHidden(props: ComponentPropsWithoutRef<typeof RadixVisuallyHidden.Root>) {
  return <RadixVisuallyHidden.Root {...props} />;
}
