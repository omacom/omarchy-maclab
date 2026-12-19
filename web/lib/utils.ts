import { createCn } from "cn/config";

// Joins class names, the later of two that set the same thing winning. The
// design's type scale is named here: unnamed, a size such as text-ui would be
// taken for a colour and dropped beside text-brand.
export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [
        {
          text: [
            "article-title",
            "page-title",
            "stat",
            "section",
            "panel",
            "article",
            "ui",
            "id",
            "caption",
            "data",
            "axis",
          ],
        },
      ],
    },
  },
});
