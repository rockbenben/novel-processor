"use client";

import { useState, type RefObject } from "react";
import { Alert, Button, Flex } from "antd";
import { DownloadOutlined, ReloadOutlined } from "@ant-design/icons";
import { useTranslations } from "next-intl";
import type { BatchReport } from "@/app/lib/processTextFiles";

export function useBatchReport(setProcessing: (value: boolean) => void, mounted: RefObject<boolean>) {
  const [batchReport, setBatchReport] = useState<BatchReport | null>(null);

  const retryExport = async (separately = false) => {
    if (!batchReport?.retry) return;
    setProcessing(true);
    try {
      const next = await batchReport.retry(separately);
      if (next && mounted.current) setBatchReport(next);
    } finally {
      if (mounted.current) setProcessing(false);
    }
  };

  return { batchReport, setBatchReport, retryExport };
}

type Props = {
  tool: "ChineseConversion" | "NovelProcessor";
  report: BatchReport;
  disabled: boolean;
  onRetry: (separately?: boolean) => Promise<void>;
};

export function TextBatchExport({ tool, report, disabled, onRetry }: Props) {
  const t = useTranslations(tool);
  const common = useTranslations("common");
  const { details, exported, failed } = report;
  return (
    <div aria-live="polite">
      <Alert
        showIcon
        type={exported === details.length ? "success" : failed === details.length ? "error" : "warning"}
        title={common("batchResult", { exported, total: details.length })}
        description={
          <>
            <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto overscroll-contain ps-5 text-[13px] leading-relaxed wrap-anywhere">
              {details.map((detail, index) => <li key={index}>{detail}</li>)}
            </ul>
            {report.retry && (
              <Flex gap="small" wrap className="mt-2">
                <Button
                  size="small"
                  type="primary"
                  danger={failed === details.length}
                  icon={<ReloadOutlined aria-hidden />}
                  className="h-auto! whitespace-normal! wrap-anywhere"
                  disabled={disabled}
                  onClick={() => onRetry()}>
                  {t("retryExport")}
                </Button>
                {report.zipFailed && (
                  <Button
                    size="small"
                    icon={<DownloadOutlined aria-hidden />}
                    className="h-auto! whitespace-normal! wrap-anywhere"
                    disabled={disabled}
                    onClick={() => onRetry(true)}>
                    {t("saveSeparately")}
                  </Button>
                )}
              </Flex>
            )}
          </>
        }
      />
    </div>
  );
}
