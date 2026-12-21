import pic0 from "../../../internal/web/macpics/air-13.svg";
import pic1 from "../../../internal/web/macpics/air-15.svg";
import pic2 from "../../../internal/web/macpics/air-m1.svg";
import pic3 from "../../../internal/web/macpics/imac.svg";
import pic4 from "../../../internal/web/macpics/mini-cube.svg";
import pic5 from "../../../internal/web/macpics/mini-flat.svg";
import pic6 from "../../../internal/web/macpics/neo.svg";
import pic7 from "../../../internal/web/macpics/pro-13.svg";
import pic8 from "../../../internal/web/macpics/pro-14.svg";
import pic9 from "../../../internal/web/macpics/pro-16.svg";
import pic10 from "../../../internal/web/macpics/pro-tower.svg";
import pic11 from "../../../internal/web/macpics/studio.svg";
import pic12 from "../../../internal/web/macpics/unknown.svg";
const pictures: Record<string, string | { src: string }> = {
  "air-13": pic0,
  "air-15": pic1,
  "air-m1": pic2,
  imac: pic3,
  "mini-cube": pic4,
  "mini-flat": pic5,
  neo: pic6,
  "pro-13": pic7,
  "pro-14": pic8,
  "pro-16": pic9,
  "pro-tower": pic10,
  studio: pic11,
  unknown: pic12,
};
export function MacPicture({ picture }: { picture: string }) {
  const pic = pictures[picture] ?? pictures.unknown;
  // These are the same small SVGs as on the Mac cards.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt="" width={36} height={25} src={typeof pic === "string" ? pic : pic.src} />;
}
