"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Alert, Button, ConfigProvider, Input, InputNumber, Typography, Space, Flex, App, Tooltip, Switch, Spin, Row, Col, Collapse, Divider, Progress, Segmented, Select, Card, Tag, theme } from "antd";
import { ScissorOutlined, OrderedListOutlined, PlayCircleOutlined, ControlOutlined, UndoOutlined, WarningOutlined, FileTextOutlined } from "@ant-design/icons";
import {
  describeExport,
  downloadFile,
  getFileTypePresetConfig,
  splitTextIntoLines,
} from "@/app/utils";
import { useTextStats } from "@/app/hooks/useTextStats";
import { useCopyToClipboard } from "@/app/hooks/useCopyToClipboard";
import { reorderChaptersByTitle, splitInlineChapterTitles, formatNovelText, inspectNovelSource } from "./novelUtils";
import useFileUpload from "@/app/hooks/useFileUpload";
import { useResetOnSourceChange } from "@/app/hooks/useResetOnSourceChange";
import { useLocalStorage } from "@/app/hooks/useLocalStorage";
import ResultCard from "@/app/components/ResultCard";
import Section from "@/app/components/styled/Section";
import ToggleRow from "@/app/components/styled/ToggleRow";
import UploadSourceCard from "@/app/components/UploadSourceCard";
import { useRevealResult } from "@/app/hooks/useRevealResult";
import { useTranslations } from "next-intl";
import { ProtectedRulePanel, effectiveCount, useProtectedRules } from "@/app/components/protectedRuleManager";
import { useFileExport } from "@/app/hooks/useFileExport";

const ProtectedRuleDrawer = dynamic(() => import("@/app/components/protectedRuleManager/ProtectedRuleDrawer"), { ssr: false });

const { Text } = Typography;

const uploadFileTypes = getFileTypePresetConfig("markdownText");
const fileEncodingOptions = [
  { value: "utf-8", label: "UTF-8" },
  { value: "gb18030", label: "GBK / GB18030" },
  { value: "big5", label: "Big5" },
  { value: "utf-16le", label: "UTF-16LE" },
  { value: "utf-16be", label: "UTF-16BE" },
  { value: "shift_jis", label: "Shift_JIS" },
  { value: "euc-kr", label: "EUC-KR" },
];

type BatchReport = { details: string[]; exported: number; failed: number };
type RunSummary = { beforeLines: number; afterLines: number; beforeChars: number; afterChars: number };
type BatchProgress = { current: number; total: number; fileName: string };
type TextConverter = (input: string) => string;

const buildRunSummary = (before: string, after: string): RunSummary => ({
  beforeLines: before ? splitTextIntoLines(before).length : 0,
  afterLines: after ? splitTextIntoLines(after).length : 0,
  beforeChars: before.length,
  afterChars: after.length,
});

const NovelProcessor = () => {
  const { message, modal } = App.useApp();
  const { token } = theme.useToken();
  const exportFile = useFileExport();
  const { copyToClipboard } = useCopyToClipboard();
  const t = useTranslations("NovelProcessor");
  const tCommon = useTranslations("common");
  const tPR = useTranslations("ProtectedRuleManager");
  const tCopy = useTranslations("CopyToClipboard");
  // 这一屏【全部落盘】。此前这里两种写法逐行交替(specialStart / collapseKeys /
  // removeDuplicateLines / mergeDuplicateChapterTitles 记得住,紧挨着的排版开关记不住),
  // 而它们在界面上就是同一个 Collapse 面板里上下相邻的 Switch —— 用户没有任何依据
  // 猜出哪个会被记住。可设置的持久偏好统一用 useLocalStorage。
  const [filterText, setFilterText] = useLocalStorage("novel-processor-filterText", "");
  // 0 = 禁用阈值（不启用"超长行豁免"规则）；min=0 阻挡负数
  const [maxFilterLineLength, setMaxFilterLineLength] = useLocalStorage<number>("novel-processor-maxFilterLineLength", 0);
  const [smartLineBreak, setSmartLineBreak] = useLocalStorage("novel-processor-smartLineBreak", true);
  const [enableIndent, setEnableIndent] = useLocalStorage("novel-processor-enableIndent", true);
  const [enableChapterSplit, setEnableChapterSplit] = useLocalStorage("novel-processor-enableChapterSplit", true);
  const [enableLineEndNumbers, setEnableLineEndNumbers] = useLocalStorage("novel-processor-enableLineEndNumbers", false);
  const [specialStart, setSpecialStart] = useLocalStorage("novel-processor-specialStart", "");
  const [collapseKeys, setCollapseKeys] = useLocalStorage<string[]>("novel-processor-collapseKeys", ["1", "2"]);
  const [conversionMode, setConversionMode] = useLocalStorage<"none" | "t2s" | "s2t">("novel-processor-conversionMode", "none");
  const [enableTrim, setEnableTrim] = useLocalStorage("novel-processor-enableTrim", true);
  const [enableParagraphSplit, setEnableParagraphSplit] = useLocalStorage("novel-processor-enableParagraphSplit", false);
  const [removeDuplicateLines, setRemoveDuplicateLines] = useLocalStorage("novel-processor-removeDuplicateLines", true);
  const [mergeDuplicateChapterTitles, setMergeDuplicateChapterTitles] = useLocalStorage("novel-processor-mergeDuplicateChapterTitles", true);

  // Custom replacement rules — shared with chinese-conversion tool via the
  // same localStorage keys so a user's protected dictionary applies in both.
  const [s2tRules, setS2tRules] = useProtectedRules("s2t");
  const [t2sRules, setT2sRules] = useProtectedRules("t2s");
  const [enableProtectedRules, setEnableProtectedRules] = useLocalStorage("novel-processor-enableProtectedRules", true);
  const [ruleDrawerOpen, setRuleDrawerOpen] = useState(false);
  const activeS2tCount = effectiveCount(s2tRules);
  const activeT2sCount = effectiveCount(t2sRules);

  const upload = useFileUpload("novel-processor");
  const {
    isFileProcessing,
    fileList,
    multipleFiles,
    readFile,
    setFileEncoding,
    sourceText,
    uploadMode,
    singleFileMode,
    setSingleFileMode,
  } = upload;
  const filesByUid = useMemo(() => new Map(fileList.map((file) => [file.uid, file])), [fileList]);
  const encodingOptions = [{ value: "auto", label: t("autoEncoding") }, ...fileEncodingOptions];
  const editedFile = useRef<File | undefined>(undefined);
  const [result, setResult] = useState("");
  const [batchReport, setBatchReport] = useState<BatchReport | null>(null);
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);
  const [runSummary, setRunSummary] = useState<RunSummary | null>(null);
  // 落盘 —— 与 chinese-conversion-directExport 对齐(同一个 tCommon("directExport")
  // 标签、同一个 Switch,此前一个记得住一个记不住)。
  const [directExport, setDirectExport] = useLocalStorage("novel-processor-directExport", false);
  // Processing is async (cold js-opencc load + formatNovelText) and isn't covered by the
  // file-reading Spin — track it so the process button shows progress and blocks re-clicks.
  const [processing, setProcessing] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const sourceStats = useTextStats(sourceText);
  const resultStats = useTextStats(result);
  const resultRef = useRevealResult(processing, Boolean(result || batchReport));

  const clearOutcome = () => {
    setResult("");
    setBatchReport(null);
    setBatchProgress(null);
    setRunSummary(null);
  };
  const resetSourceOutcome = () => {
    editedFile.current = undefined;
    clearOutcome();
  };
  useResetOnSourceChange(sourceText, clearOutcome);

  const singleFileName = multipleFiles[0]?.name || "novel.txt";
  const hasSingleSource = uploadMode === "single" && Boolean(sourceText.trim());
  const chapterActionsDisabled = processing || isFileProcessing || !hasSingleSource;
  const sourceInspection = useMemo(
    () => (hasSingleSource ? inspectNovelSource(sourceText) : null),
    [hasSingleSource, sourceText],
  );

  const hasCustomSettings =
    filterText !== "" ||
    maxFilterLineLength !== 0 ||
    !smartLineBreak ||
    !enableIndent ||
    !enableChapterSplit ||
    enableLineEndNumbers ||
    specialStart !== "" ||
    conversionMode !== "none" ||
    !enableTrim ||
    enableParagraphSplit ||
    !removeDuplicateLines ||
    !mergeDuplicateChapterTitles ||
    singleFileMode ||
    directExport;

  const advancedActiveCount = [
    enableLineEndNumbers,
    Boolean(specialStart.trim()),
    Boolean(filterText.trim()),
    singleFileMode,
    directExport,
  ].filter(Boolean).length;

  const handleResetDefaults = () => {
    setFilterText("");
    setMaxFilterLineLength(0);
    setSmartLineBreak(true);
    setEnableIndent(true);
    setEnableChapterSplit(true);
    setEnableLineEndNumbers(false);
    setSpecialStart("");
    setConversionMode("none");
    setEnableTrim(true);
    setEnableParagraphSplit(false);
    setRemoveDuplicateLines(true);
    setMergeDuplicateChapterTitles(true);
    setSingleFileMode(false);
    setDirectExport(false);
    message.success(t("resetDefaultsDone"));
  };

  const copyOutput = async (text: string) => {
    try {
      await copyToClipboard(text);
    } catch (error) {
      console.error("小说复制失败:", error);
      if (mounted.current) message.error(tCopy("failure"));
    }
  };

  const loadConverter = async (): Promise<TextConverter | undefined> => {
    if (conversionMode !== "t2s" && conversionMode !== "s2t") return undefined;
    const rules = enableProtectedRules ? (conversionMode === "s2t" ? s2tRules : t2sRules) : [];
    const protectedDict = rules.filter((r) => r.from && r.to).map((r) => [r.from, r.to]);
    // 空数组表示关闭保护词典，也可跳过浏览器不需要的 node:fs 自动加载。
    const fromTo = conversionMode === "t2s" ? ({ from: "tw" as const, to: "cn" as const }) : ({ from: "cn" as const, to: "tw" as const });
    const { createConverter } = await import("js-opencc");
    return createConverter(fromTo, protectedDict);
  };

  const processText = async (input: string, converter: TextConverter | undefined): Promise<string | null> => {
    if (!input.trim()) return "";
    if (!mounted.current) return null;
    try {
      return await formatNovelText(converter ? converter(input) : input, {
        enableChapterSplit,
        filterText,
        maxFilterLineLength,
        enableLineEndNumbers,
        enableParagraphSplit,
        smartLineBreak,
        enableTrim,
        mergeDuplicateChapterTitles,
        removeDuplicateLines,
        enableIndent,
        specialStart,
      });
    } catch (error) {
      console.error("小说处理失败:", error);
      const detail = error instanceof Error ? error.message : String(error);
      if (mounted.current) message.error(detail ? `${t("processFailed")}: ${detail}` : t("processFailed"), 10);
      return null;
    }
  };

  const handleMultipleProcess = async (converter: TextConverter | undefined) => {
    if (multipleFiles.length === 0) {
      message.error(t("errorNoFile"));
      return;
    }

    const items = fileList.filter((item): item is (typeof fileList)[number] & { localFile: File } => Boolean(item.localFile));
    const report: BatchReport = { details: [], exported: 0, failed: 0 };
    for (const [index, { localFile: file, encoding }] of items.entries()) {
      if (!mounted.current) return;
      setBatchProgress({ current: index + 1, total: items.length, fileName: file.name });
      const input = await new Promise<string | null>((resolve) => readFile(file, resolve, () => resolve(null), encoding));
      if (!mounted.current) return;
      if (input === null) {
        report.failed++;
        report.details.push(`${file.name} · ${tCommon("fileReadFailed")}`);
        continue;
      }
      const output = await processText(input, converter);
      if (!mounted.current) return;
      if (output === null) {
        report.failed++;
        report.details.push(`${file.name} · ${t("processFailed")}`);
        continue;
      }
      if (!output) {
        report.details.push(`${file.name} · ${tCommon("emptyResult")}`);
        continue;
      }
      try {
        const saved = await downloadFile(output, file.name);
        const detail = saved.dir ? describeExport(tCommon, saved) : tCommon("browserDownloadRequested", { fileName: saved.fileName });
        report.exported++;
        report.details.push(saved.fileName === file.name ? detail : `${file.name} · ${detail}`);
      } catch (error) {
        console.error("小说导出失败:", error);
        report.failed++;
        report.details.push(tCommon("exportFailed", { fileName: file.name }));
      }
    }
    if (mounted.current) setBatchReport(report);
  };

  const handleProcess = async () => {
    if (processing || isFileProcessing || ruleDrawerOpen) return;
    if (uploadMode === "single" && !hasSingleSource) {
      message.warning(tCommon("noSourceText"));
      return;
    }
    clearOutcome();
    setProcessing(true);
    try {
      let converter: TextConverter | undefined;
      try {
        converter = await loadConverter();
      } catch (error) {
        console.error("小说处理:转换器加载失败", error);
        // 保留内存中的稿件，让用户再次点击「开始处理」或保存后手动刷新。
        if (mounted.current) message.error(t("conversionLoadFailed"), 10);
        return;
      }
      if (!mounted.current) return;
      if (uploadMode === "multiple") {
        await handleMultipleProcess(converter);
        return;
      }
      const output = await processText(sourceText, converter);
      if (!mounted.current || output === null) return;
      if (!output) {
        message.info(tCommon("emptyResult"));
      } else if (directExport) {
        await exportFile(output, singleFileName);
      } else {
        setResult(output);
        setRunSummary(buildRunSummary(sourceText, output));
        await copyOutput(output);
      }
    } finally {
      if (mounted.current) {
        setBatchProgress(null);
        setProcessing(false);
      }
    }
  };

  const handleSplitChapters = () => {
    const processed = splitInlineChapterTitles(sourceText);
    if (processed === sourceText) {
      message.info(t("noInlineChapters"));
      return;
    }
    clearOutcome();
    setResult(processed);
    setRunSummary(buildRunSummary(sourceText, processed));
    message.success(t("chapterSplitDone"));
  };

  // 依据章节名重排
  const handleReorderChapters = () => {
    const { output, chapters } = reorderChaptersByTitle(sourceText);
    if (!chapters) {
      message.info(t("infoNoChapters"));
      return;
    }
    clearOutcome();
    setResult(output);
    setRunSummary(buildRunSummary(sourceText, output));
    message.success(t("reorderComplete", { chapters }));
  };

  const handleMoveResultToSource = () => {
    if (!result) return;
    editedFile.current = multipleFiles[0];
    upload.setSourceText(result);
    clearOutcome();
  };

  return (
    <Spin spinning={isFileProcessing} description={tCommon("pleaseWait")} size="large">
      <Row gutter={[16, 16]}>
        {/* Left Column: Input and Main Actions */}
        <Col xs={24} lg={14}>
          <Flex vertical gap="middle">
            <UploadSourceCard
              upload={{
                ...upload,
                setSourceText: (text) => {
                  editedFile.current = multipleFiles[0];
                  upload.setSourceText(text);
                },
              }}
              stats={sourceStats}
              fileTypes={uploadFileTypes}
              multiFile
              textDirection="auto"
              locked={processing || isFileProcessing}
              onClear={resetSourceOutcome}
              onSourceChange={resetSourceOutcome}
              itemRender={(originNode, file) => {
                const item = filesByUid.get(file.uid);
                if (!item?.localFile) return originNode;
                return (
                  <Flex align="baseline" gap="small">
                    <div className="min-w-0 flex-1">{originNode}</div>
                    <Select
                      size="small"
                      className="w-36 max-w-[50%]"
                      aria-label={`${tCommon("fileEncoding")} (${file.name})`}
                      value={item.encoding ?? "auto"}
                      disabled={processing || isFileProcessing}
                      options={encodingOptions}
                      onChange={(encoding) => {
                        const apply = () => {
                          if (mounted.current) setFileEncoding(file.uid, encoding === "auto" ? undefined : encoding, resetSourceOutcome);
                        };
                        if (uploadMode === "single" && editedFile.current === item.localFile) {
                          modal.confirm({ title: t("reloadEditedSource"), focusable: { autoFocusButton: "cancel" }, okButtonProps: { danger: true }, onOk: apply });
                        } else {
                          apply();
                        }
                      }}
                    />
                  </Flex>
                );
              }}>
              {sourceInspection && (
                <Flex wrap align="center" gap={6} style={{ marginTop: 8 }}>
                  <Tag
                    icon={<FileTextOutlined aria-hidden />}
                    color={sourceInspection.chapters > 0 ? "processing" : "default"}
                    style={{ margin: 0 }}>
                    {sourceInspection.chapters > 0
                      ? t("chaptersDetected", { count: sourceInspection.chapters })
                      : t("noChaptersDetected")}
                  </Tag>
                  {sourceInspection.outOfOrder && (
                    <Tag icon={<WarningOutlined aria-hidden />} color="warning" style={{ margin: 0 }}>
                      {t("chaptersOutOfOrder")}
                    </Tag>
                  )}
                  {sourceInspection.hasGarbled && (
                    <Tag icon={<WarningOutlined aria-hidden />} color="warning" style={{ margin: 0 }}>
                      {t("garbledDetected")}
                    </Tag>
                  )}
                </Flex>
              )}
            </UploadSourceCard>

            <Button type="primary" size="large" loading={processing} aria-busy={processing} disabled={isFileProcessing || ruleDrawerOpen || undefined} onClick={handleProcess} block icon={<PlayCircleOutlined aria-hidden />}>
              {tCommon("startProcess")}
            </Button>
            <Flex gap="small">
              <Tooltip title={t(uploadMode === "multiple" ? "chapterSingleFileOnly" : "tooltipChapterSplitOnly")}>
                <span className="min-w-0 flex-1">
                  <Button
                    block
                    className="h-auto! min-h-8 whitespace-normal! wrap-anywhere"
                    variant="outlined"
                    disabled={chapterActionsDisabled}
                    onClick={handleSplitChapters}
                    icon={<ScissorOutlined aria-hidden />}>
                    {t("chapterSplitBtn")}
                  </Button>
                </span>
              </Tooltip>
              <Tooltip title={t(uploadMode === "multiple" ? "chapterSingleFileOnly" : "tooltipChapterReorder")}>
                <span className="min-w-0 flex-1">
                  <Button
                    block
                    className="h-auto! min-h-8 whitespace-normal! wrap-anywhere"
                    variant="outlined"
                    disabled={chapterActionsDisabled}
                    icon={<OrderedListOutlined aria-hidden />}
                    onClick={handleReorderChapters}>
                    {t("chapterReorderBtn")}
                  </Button>
                </span>
              </Tooltip>
            </Flex>

            {processing && batchProgress && (
              <div
                style={{
                  background: token.colorFillQuaternary,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  borderRadius: token.borderRadius,
                  padding: "10px 12px",
                }}>
                <Flex vertical gap={6}>
                  <Text type="secondary" className="!text-xs">
                    {tCommon("batchProcessing", {
                      current: batchProgress.current,
                      total: batchProgress.total,
                      fileName: batchProgress.fileName,
                    })}
                  </Text>
                  <Progress
                    percent={Math.round((batchProgress.current / batchProgress.total) * 100)}
                    size="small"
                    showInfo={false}
                  />
                </Flex>
              </div>
            )}

            <div ref={resultRef}>
              {result && (
                <Flex vertical gap="small">
                  {runSummary && (
                    <Text type="secondary" className="!text-xs">
                      {t("processSummary", {
                        beforeLines: runSummary.beforeLines.toLocaleString(),
                        afterLines: runSummary.afterLines.toLocaleString(),
                        beforeChars: runSummary.beforeChars.toLocaleString(),
                        afterChars: runSummary.afterChars.toLocaleString(),
                      })}
                    </Text>
                  )}
                  <ConfigProvider componentDisabled={processing}>
                    <ResultCard
                      textDirection="auto"
                      content={result}
                      stats={resultStats}
                      onChange={processing ? undefined : setResult}
                      onCopy={() => void copyOutput(result)}
                      onExport={() => void exportFile(result, singleFileName)}
                      onMoveToSource={processing ? undefined : handleMoveResultToSource}
                      rows={12}
                    />
                  </ConfigProvider>
                </Flex>
              )}
              {batchReport && (
                <Alert
                  showIcon
                  type={batchReport.exported === batchReport.details.length ? "success" : batchReport.failed === batchReport.details.length ? "error" : "warning"}
                  title={tCommon("batchResult", { exported: batchReport.exported, total: batchReport.details.length })}
                  description={
                    <ul className="max-h-48 list-disc overflow-y-auto ps-5">
                      {batchReport.details.map((detail, index) => <li key={index}>{detail}</li>)}
                    </ul>
                  }
                />
              )}
            </div>
          </Flex>
        </Col>

        {/* Right Column: Settings */}
        <Col xs={24} lg={10}>
          <ConfigProvider componentDisabled={processing}><Flex vertical gap="middle">
            <Card
              title={tCommon("configuration")}
              extra={
                <Button
                  type="text"
                  size="small"
                  icon={<UndoOutlined aria-hidden />}
                  disabled={!hasCustomSettings || processing || undefined}
                  onClick={handleResetDefaults}>
                  {tCommon("resetDefaults")}
                </Button>
              }
              styles={{
                body: { padding: "8px 16px" },
              }}>
              <Collapse
                ghost
                size="small"
                activeKey={collapseKeys}
                onChange={(keys) => setCollapseKeys(keys as string[])}
                items={[
                  {
                    key: "1",
                    label: (
                      <Space>
                        <ScissorOutlined aria-hidden />
                        <Typography.Text strong>{t("typesetting")}</Typography.Text>
                      </Space>
                    ),
                    children: (
                      <Section noGap>
                        <Flex vertical gap="small">
                          <ToggleRow label={tCommon("smartLineBreak")} hint={t("hintSmartLineBreak")}>
                            <Switch size="small" checked={smartLineBreak} onChange={setSmartLineBreak} aria-label={tCommon("smartLineBreak")} />
                          </ToggleRow>
                          {smartLineBreak && (
                            <ToggleRow label={t("indent")} sub>
                              <Switch size="small" checked={enableIndent} onChange={setEnableIndent} aria-label={t("indent")} />
                            </ToggleRow>
                          )}
                          <ToggleRow label={t("paragraphSplit")} hint={t("hintParagraphSplit")}>
                            <Switch size="small" checked={enableParagraphSplit} onChange={setEnableParagraphSplit} aria-label={t("paragraphSplit")} />
                          </ToggleRow>
                          <ToggleRow label={t("trimSpaces")}>
                            <Switch size="small" checked={enableTrim} onChange={setEnableTrim} aria-label={t("trimSpaces")} />
                          </ToggleRow>
                        </Flex>
                      </Section>
                    ),
                  },
                  {
                    key: "2",
                    label: (
                      <Space>
                        <OrderedListOutlined aria-hidden />
                        <Typography.Text strong>{t("chapterGroup")}</Typography.Text>
                      </Space>
                    ),
                    children: (
                      <Section noGap>
                        <Flex vertical gap="small">
                          <ToggleRow label={t("chapterSplit")} hint={t("hintChapterSplit")}>
                            <Switch size="small" checked={enableChapterSplit} onChange={setEnableChapterSplit} aria-label={t("chapterSplit")} />
                          </ToggleRow>
                          <ToggleRow label={t("mergeDuplicateChapterTitles")} hint={t("hintMergeChapterTitles")}>
                            <Switch size="small" checked={mergeDuplicateChapterTitles} onChange={setMergeDuplicateChapterTitles} aria-label={t("mergeDuplicateChapterTitles")} />
                          </ToggleRow>
                          <ToggleRow label={t("removeDuplicates")}>
                            <Switch size="small" checked={removeDuplicateLines} onChange={setRemoveDuplicateLines} aria-label={t("removeDuplicates")} />
                          </ToggleRow>
                        </Flex>
                      </Section>
                    ),
                  },
                  {
                    key: "3",
                    label: (
                      <Space>
                        <ControlOutlined aria-hidden />
                        <Typography.Text strong>{tCommon("advancedSettings")}</Typography.Text>
                        {advancedActiveCount > 0 && (
                          <Tag color="processing" style={{ margin: 0 }}>
                            {advancedActiveCount}
                          </Tag>
                        )}
                      </Space>
                    ),
                    children: (
                      <Section noGap>
                        <Flex vertical gap="small">
                          <ToggleRow label={t("lineEndNumbers")} hint={t("hintLineEndNumbers")}>
                            <Switch size="small" checked={enableLineEndNumbers} onChange={setEnableLineEndNumbers} aria-label={t("lineEndNumbers")} />
                          </ToggleRow>

                          <Divider className="!my-0" />

                          <Flex vertical gap={4}>
                            <Text>{t("specialStartLabel")}</Text>
                            <Text type="secondary" className="!text-xs">
                              {t("hintSpecialStart")}
                            </Text>
                            <Input value={specialStart || ""} onChange={(e) => setSpecialStart(e.target.value)} placeholder={t("specialStartPlaceholder")} allowClear aria-label={t("specialStartLabel")} />
                          </Flex>

                          <Flex vertical gap={4}>
                            <Text>{t("filterLabel")}</Text>
                            <Text type="secondary" className="!text-xs">
                              {t("hintFilter")}
                            </Text>
                            <Input placeholder={t("filterPlaceholder")} value={filterText || ""} onChange={(e) => setFilterText(e.target.value)} allowClear aria-label={t("filterLabel")} />
                            {filterText ? (
                              <Flex vertical gap={4} style={{ paddingInlineStart: 16 }}>
                                <Text>{t("thresholdLabel")}</Text>
                                <Text type="secondary" className="!text-xs">
                                  {t("hintThreshold")}
                                </Text>
                                <InputNumber
                                  min={0}
                                  placeholder={t("thresholdPlaceholder")}
                                  value={maxFilterLineLength}
                                  onChange={(value) => setMaxFilterLineLength(value ?? 0)}
                                  suffix={
                                    maxFilterLineLength === 0 ? (
                                      <Text type="secondary" className="!text-xs">
                                        {t("thresholdDisabled")}
                                      </Text>
                                    ) : null
                                  }
                                  className="!w-full"
                                  aria-label={t("thresholdAria")}
                                />
                              </Flex>
                            ) : null}
                          </Flex>

                          <Divider className="!my-0" />

                          <ToggleRow label={tCommon("singleFileMode")} hint={tCommon("singleFileModeTooltip")}>
                            <Switch size="small" checked={singleFileMode} onChange={setSingleFileMode} aria-label={tCommon("singleFileMode")} />
                          </ToggleRow>
                          {multipleFiles.length < 2 && (
                            <ToggleRow label={tCommon("directExport")}>
                              <Switch size="small" checked={directExport} onChange={setDirectExport} aria-label={tCommon("directExport")} />
                            </ToggleRow>
                          )}
                        </Flex>
                      </Section>
                    ),
                  },
                ]}
              />
            </Card>

            <ProtectedRulePanel
              topContent={
                <Flex wrap align="center" justify="space-between" gap="small">
                  <span>{t("conversion")}</span>
                  <Segmented
                    aria-label={t("conversion")}
                    classNames={{ root: "min-w-0 max-w-full", item: "min-w-0", label: "whitespace-normal! wrap-anywhere" }}
                    value={conversionMode}
                    disabled={processing}
                    onChange={(value) => setConversionMode(value as "none" | "t2s" | "s2t")}
                    size="small"
                    options={[
                      { label: t("conversionNone"), value: "none" },
                      { label: tPR("directionT2s"), value: "t2s" },
                      { label: tPR("directionS2t"), value: "s2t" },
                    ]}
                  />
                </Flex>
              }
              enabled={enableProtectedRules}
              onEnabledChange={setEnableProtectedRules}
              s2tCount={activeS2tCount}
              t2sCount={activeT2sCount}
              onOpenDrawer={() => setRuleDrawerOpen(true)}
              inactiveHint={conversionMode === "none" ? t("rulesInactiveHint") : undefined}
            />
          </Flex></ConfigProvider>
        </Col>
      </Row>
      <ProtectedRuleDrawer open={ruleDrawerOpen} onClose={() => setRuleDrawerOpen(false)} s2tRules={s2tRules} setS2tRules={setS2tRules} t2sRules={t2sRules} setT2sRules={setT2sRules} />
    </Spin>
  );
};

export default NovelProcessor;
