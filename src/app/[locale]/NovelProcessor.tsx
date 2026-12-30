"use client";

import { useComputation, useTaskRunner } from "@/app/hooks/useComputation";
import { run } from "./task";

import React, { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Button, ConfigProvider, Input, InputNumber, Typography, Space, Flex, App, Tooltip, Switch, Row, Col, Collapse, Divider, Progress, Segmented, Select, Card, Tag, theme } from "antd";
import { ArrowUpOutlined, ScissorOutlined, OrderedListOutlined, PlayCircleOutlined, ControlOutlined, UndoOutlined, WarningOutlined, FileTextOutlined } from "@ant-design/icons";
import {
  getFileTypePresetConfig,
} from "@/app/utils";
import { useTextStats } from "@/app/hooks/useTextStats";
import { useCopyToClipboard } from "@/app/hooks/useCopyToClipboard";
import { chapters, run as format, type RunSummary } from "./formatTask";
import { shouldComputeInWorker } from "@/app/lib/largeTextPolicy";
import type { Conversion } from "@/app/components/protectedRuleManager/createProtectedConverter";
import { TextBatchExport, useBatchReport } from "@/app/components/TextBatchExport";
import { AUTO_ZIP_COUNT, processTextFiles, type BatchProgress } from "@/app/lib/processTextFiles";
import useFileUpload from "@/app/hooks/useFileUpload";
import { useResetOnSourceChange } from "@/app/hooks/useResetOnSourceChange";
import { useLocalStorage } from "@/app/hooks/useLocalStorage";
import ResultCard from "@/app/components/ResultCard";
import Section from "@/app/components/styled/Section";
import ToggleRow from "@/app/components/styled/ToggleRow";
import UploadSourceCard from "@/app/components/UploadSourceCard";
import { useRevealResult } from "@/app/hooks/useRevealResult";
import { useTranslations } from "next-intl";
import { createProtectedConverter, ProtectedRulePanel, effectiveCount, useProtectedRules } from "@/app/components/protectedRuleManager";
import { useLockExportFolder } from "@/app/components/ExportFolder";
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

type TextConverter = (input: string) => string;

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
  const [removeSeparators, setRemoveSeparators] = useLocalStorage("novel-processor-removeSeparators", false);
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
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);
  const [runSummary, setRunSummary] = useState<RunSummary | null>(null);
  // 落盘 —— 与 chinese-conversion-directExport 对齐(同一个 tCommon("directExport")
  // 标签、同一个 Switch,此前一个记得住一个记不住)。
  const [directExport, setDirectExport] = useLocalStorage("novel-processor-directExport", false);
  // Processing is async (cold js-opencc load + formatNovelText) and isn't covered by the
  // file-reading state — track it so the process button shows progress and blocks re-clicks.
  const [processing, setProcessing] = useState(false);
  const [exporting, setExporting] = useState(false);
  useLockExportFolder(processing || exporting);
  const mounted = useRef(true);
  const { batchReport, setBatchReport, retryExport } = useBatchReport(setProcessing, mounted);
  const [batchZip, setBatchZip] = useLocalStorage("novel-processor-batchZip", false);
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
  const inspectionInput = useMemo(() => ({ source: hasSingleSource ? sourceText : "" }), [hasSingleSource, sourceText]);
  const { data: sourceInspection, notice } = useComputation("novel", run, inspectionInput);

  const hasCustomSettings =
    filterText !== "" ||
    maxFilterLineLength !== 0 ||
    !smartLineBreak ||
    !enableIndent ||
    removeSeparators ||
    !enableChapterSplit ||
    enableLineEndNumbers ||
    specialStart !== "" ||
    conversionMode !== "none" ||
    !enableTrim ||
    enableParagraphSplit ||
    !removeDuplicateLines ||
    !mergeDuplicateChapterTitles ||
    singleFileMode ||
    directExport ||
    batchZip;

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
    setRemoveSeparators(false);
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
    setBatchZip(false);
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

  const runner = useTaskRunner();
  useEffect(() => () => runner.dispose(), [runner, sourceText]);
  const conversion: Conversion | undefined = conversionMode === "s2t" || conversionMode === "t2s" ? {
    options: conversionMode === "t2s" ? { from: "tw", to: "cn" } : { from: "cn", to: "tw" },
    rules: enableProtectedRules ? (conversionMode === "s2t" ? s2tRules : t2sRules) : [],
  } : undefined;

  const processText = async (input: string, converter: TextConverter | undefined) => {
    if (!mounted.current) return null;
    try {
      const options = {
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
        removeSeparators,
        specialStart,
      };
      const request = { source: input, action: "format" as const, conversion, options };
      return shouldComputeInWorker(input) ? await runner.run("novelFormat", request) : await format(request, converter);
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
    const report = await processTextFiles({
      zipPreferred: multipleFiles.length < AUTO_ZIP_COUNT && batchZip,
      archiveName: "processed.zip",
      fileList, readFile, processText: async (input) => input.trim() ? (await processText(input, converter))?.output ?? null : "",
      isMounted: () => mounted.current, onProgress: setBatchProgress,
      t: tCommon, processError: t("processFailed"),
    });
    if (report && mounted.current) setBatchReport(report);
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
        if (conversion && (uploadMode === "multiple" || !shouldComputeInWorker(sourceText))) {
          converter = await createProtectedConverter(conversion.options, conversion.rules);
        }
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
      const processed = await processText(sourceText, converter);
      if (!mounted.current || !processed) return;
      const { output, summary } = processed;
      if (!output) {
        message.info(tCommon("emptyResult"));
        return;
      }
      const showResult = () => {
        if (!mounted.current) return;
        setResult(output);
        setRunSummary(summary);
      };
      if (directExport) {
        await exportFile(output, singleFileName, undefined, undefined, showResult);
      } else {
        showResult();
        await copyOutput(output);
      }
    } finally {
      if (mounted.current) {
        setBatchProgress(null);
        setProcessing(false);
      }
    }
  };

  const handleExportFile = async () => {
    setExporting(true);
    try {
      await exportFile(result, singleFileName);
    } finally {
      setExporting(false);
    }
  };

  const processChapters = async (action: "split" | "reorder") => {
    if (chapterActionsDisabled) return;
    setProcessing(true);
    try {
      const result = shouldComputeInWorker(sourceText)
        ? await runner.run("novelFormat", { source: sourceText, action })
        : chapters(sourceText, action);
      if (!mounted.current) return;
      if (!result.summary) {
        message.info(t(action === "split" ? "noInlineChapters" : "infoNoChapters"));
        return;
      }
      clearOutcome();
      setResult(result.output);
      setRunSummary(result.summary);
      message.success(action === "split" ? t("chapterSplitDone") : t("reorderComplete", { chapters: result.chapters }));
    } catch {
      if (mounted.current) message.error(t("processFailed"));
    } finally {
      if (mounted.current) setProcessing(false);
    }
  };

  const handleMoveResultToSource = () => {
    if (!result) return;
    editedFile.current = multipleFiles[0];
    upload.setSourceText(result);
    clearOutcome();
  };

  return (
    <div aria-busy={isFileProcessing || undefined}>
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
              locked={processing}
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
              {notice}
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
                  {sourceInspection.hasGarbled && (
                    <Tag icon={<WarningOutlined aria-hidden />} color="warning" style={{ margin: 0 }}>
                      {t("garbledDetected")}
                    </Tag>
                  )}
                </Flex>
              )}
            </UploadSourceCard>

            {multipleFiles.length >= AUTO_ZIP_COUNT ? (
              <Text type="secondary" className="wrap-anywhere">{t("autoZip", { count: AUTO_ZIP_COUNT })}</Text>
            ) : multipleFiles.length > 1 && (
              <ToggleRow label={t("zipFiles")}>
                <Switch size="small" disabled={processing || isFileProcessing || ruleDrawerOpen} checked={batchZip} onChange={setBatchZip} aria-label={t("zipFiles")} />
              </ToggleRow>
            )}
            <a className="flex items-center gap-2 self-start py-1 text-[var(--accent-text)] min-[992px]:hidden" href="#novel-options">
              <ControlOutlined aria-hidden />{tCommon("configuration")}
            </a>
            <Button type="primary" size="large" id="novel-process" loading={processing} aria-busy={processing} disabled={isFileProcessing || ruleDrawerOpen || undefined} onClick={handleProcess} block icon={<PlayCircleOutlined aria-hidden />}>
              {tCommon("startProcess")}
            </Button>
            {/* Unmount open tooltips on clear so their window listeners release the previous book. */}
            <Flex gap="small" key={hasSingleSource ? "book" : "empty"}>
              <Tooltip title={t(uploadMode === "multiple" ? "chapterSingleFileOnly" : "tooltipChapterSplitOnly")}>
                <span className="min-w-0 flex-1">
                  <Button
                    block
                    className="h-auto! min-h-8 whitespace-normal! wrap-anywhere"
                    variant="outlined"
                    disabled={chapterActionsDisabled}
                    onClick={() => processChapters("split")}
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
                    onClick={() => processChapters("reorder")}>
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
                  <ConfigProvider componentDisabled={processing || exporting}>
                    <ResultCard
                      textDirection="auto"
                      content={result}
                      stats={resultStats}
                      onChange={processing ? undefined : setResult}
                      onCopy={() => void copyOutput(result)}
                      onExport={handleExportFile}
                      onMoveToSource={processing ? undefined : handleMoveResultToSource}
                      rows={12}
                    />
                  </ConfigProvider>
                </Flex>
              )}
              {batchReport && (
                <TextBatchExport tool="NovelProcessor" report={batchReport} disabled={processing || isFileProcessing || ruleDrawerOpen} onRetry={retryExport} />
              )}
            </div>
          </Flex>
        </Col>

        {/* Right Column: Settings */}
        <Col xs={24} lg={10}>
          <ConfigProvider componentDisabled={processing}><Flex vertical gap="middle">
            <Card
              id="novel-options"
              tabIndex={-1}
              title={<span className="upload-source-title"><ControlOutlined aria-hidden />{tCommon("configuration")}</span>}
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
                          <ToggleRow label={t("removeSeparators")} hint={t("hintRemoveSeparators")}>
                            <Switch size="small" checked={removeSeparators} onChange={setRemoveSeparators} aria-label={t("removeSeparators")} />
                          </ToggleRow>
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
            <a className="flex items-center gap-2 self-start py-1 text-[var(--accent-text)] min-[992px]:hidden" href="#novel-process">
              <ArrowUpOutlined aria-hidden />{tCommon("startProcess")}
            </a>
          </Flex></ConfigProvider>
        </Col>
      </Row>
      <ProtectedRuleDrawer open={ruleDrawerOpen} onClose={() => setRuleDrawerOpen(false)} s2tRules={s2tRules} setS2tRules={setS2tRules} t2sRules={t2sRules} setT2sRules={setT2sRules} />
    </div>
  );
};

export default NovelProcessor;
