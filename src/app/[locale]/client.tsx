"use client";

import React from "react";
import { ReadOutlined } from "@ant-design/icons";
import { useTranslations, useLocale } from "next-intl";
import { getDocUrl } from "@/app/utils";
import ToolPage from "@/app/components/styled/ToolPage";
import NovelProcessor from "./NovelProcessor";

const ClientPage = () => {
  const t = useTranslations("NovelProcessor");
  const locale = useLocale();
  const userGuideUrl = getDocUrl("guide/text/novel-processor.html", locale);

  return (
    <ToolPage
      showExportFolder
      icon={<ReadOutlined />}
      toolKey="novelProcessor"
      guideUrl={userGuideUrl}
      description={
        <>
          {t("description")}{" "}
          {t.rich("desktopReading", {
            link: (name) => (
              <a
                href="https://github.com/rockbenben/shuzhai/releases/latest"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "var(--accent-text)", fontWeight: 600 }}
                className="underline underline-offset-2">
                {name}
              </a>
            ),
          })}
        </>
      }>
      <NovelProcessor />
    </ToolPage>
  );
};

export default ClientPage;
