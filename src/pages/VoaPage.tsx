import ShowsPage from "./ShowsPage";
import type { ThemeColors } from "../types";

export default function VoaPage({ c }: { c: ThemeColors }) {
  return <ShowsPage c={c} libraryScope="voa" />;
}