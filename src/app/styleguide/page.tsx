import { notFound } from "next/navigation";
import { StyleGuide } from "../../ui/styleguide/StyleGuide";

/** Dev-only token and component reference. Production answers 404 (Req 50.10, 50.11). */
export default function StyleGuidePage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <StyleGuide />;
}
