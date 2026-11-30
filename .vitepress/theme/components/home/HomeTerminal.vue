<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { withBase } from "vitepress";
import { Motion } from "motion-v";
import { ArrowRight, Check, Copy } from "lucide-vue-next";
import { HOME_STATS, TERMINAL_TABS, type TerminalTab } from "./home-data";
import { useSectionScrub } from "./motion";

const CAPABILITY_CHECKS: readonly string[] = [
  "Bearer API Key / JWT 统一认证与结构化错误",
  "六条 WebSocket 公开事件流与有界 NDJSON 监听",
  "离线能力发现：yoao capabilities --json",
];

const TAB_INDICATOR_TRANSITION = {
  type: "spring",
  stiffness: 420,
  damping: 36,
} as const;

const sectionRef = ref<HTMLElement | null>(null);
const { y, opacity } = useSectionScrub(sectionRef, { travelY: 22, opacityFrom: 0.3 });

const tabId = ref<TerminalTab["id"]>("cli");
const copied = ref(false);
let copyResetTimer: ReturnType<typeof setTimeout> | undefined;

const activeTab = computed<TerminalTab>(
  () => TERMINAL_TABS.find((tab) => tab.id === tabId.value) ?? TERMINAL_TABS[0],
);

function clearCopyTimer(): void {
  if (copyResetTimer !== undefined) {
    clearTimeout(copyResetTimer);
    copyResetTimer = undefined;
  }
}

function selectTab(nextId: TerminalTab["id"]): void {
  tabId.value = nextId;
  clearCopyTimer();
  copied.value = false;
}

async function handleCopy(): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard) {
    copied.value = false;
    return;
  }
  try {
    await navigator.clipboard.writeText(activeTab.value.rawCopy);
    clearCopyTimer();
    copied.value = true;
    copyResetTimer = setTimeout(() => {
      copied.value = false;
      copyResetTimer = undefined;
    }, 1600);
  } catch {
    copied.value = false;
  }
}

onBeforeUnmount(clearCopyTimer);
</script>

<template>
  <section id="terminal" ref="sectionRef" class="py-28 md:py-36">
    <Motion
      as="div"
      :style="{ y, opacity }"
      class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 will-change-transform"
    >
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        <div class="lg:col-span-5 flex flex-col gap-5">
          <div class="yoao-home-eyebrow">SCRIPTABLE PLATFORM</div>
          <h2 class="yoao-home-heading m-0 text-[32px] md:text-[42px]">
            用终端与 Python
            <br />
            驱动整条数据管线。
          </h2>
          <p class="m-0 text-[15px] leading-[1.68] text-home-ink-2">
            后端基于 FastAPI 与 OpenAPI 3.1，提供
            <span class="yoao-home-mono text-home-ink-1">{{ HOME_STATS.apiRoutes }}</span>
            个接口（覆盖
            <span class="yoao-home-mono text-home-ink-1">{{ HOME_STATS.apiModules }}</span>
            个业务模块）。官方同步维护
            <code class="yoao-home-mono text-[13px]">yoao-sdk</code>、全命令
            <code class="yoao-home-mono text-[13px]">--json</code>
            CLI、TUI 监控面板与结构化 Agent 能力发现。
          </p>

          <div class="space-y-2.5 pt-2 yoao-home-mono text-[12px]">
            <div
              v-for="item in CAPABILITY_CHECKS"
              :key="item"
              class="flex items-center gap-2.5 text-home-ink-2"
            >
              <span class="text-home-signal" aria-hidden="true">✓</span>
              <span>{{ item }}</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-3 pt-2">
            <a :href="withBase('/sdk/quickstart')" class="yoao-home-btn-primary">
              <span>SDK 快速上手</span>
              <ArrowRight :size="14" aria-hidden="true" />
            </a>
            <a :href="withBase('/api/')" class="yoao-home-btn-ghost">
              <span>OpenAPI 参考</span>
            </a>
          </div>
        </div>

        <div class="lg:col-span-7">
          <div class="yoao-home-card overflow-hidden">
            <div class="flex items-center justify-between px-4 h-11 border-b border-home-hairline">
              <div
                role="tablist"
                aria-label="代码接口示例"
                class="flex items-center gap-5 h-full"
              >
                <button
                  v-for="tab in TERMINAL_TABS"
                  :id="`terminal-tab-${tab.id}`"
                  :key="tab.id"
                  role="tab"
                  type="button"
                  :aria-selected="tab.id === tabId ? 'true' : 'false'"
                  :aria-controls="`terminal-panel-${tab.id}`"
                  class="relative h-full inline-flex items-center yoao-home-mono text-[12px] cursor-pointer transition-colors"
                  :class="
                    tab.id === tabId
                      ? 'text-home-ink-1'
                      : 'text-home-ink-3 hover:text-home-ink-2'
                  "
                  @click="selectTab(tab.id)"
                >
                  <span>{{ tab.label }}</span>
                  <Motion
                    v-if="tab.id === tabId"
                    as="span"
                    layout-id="terminal-tab-underline"
                    :transition="TAB_INDICATOR_TRANSITION"
                    class="absolute bottom-0 left-0 right-0 h-[1.5px] bg-home-ink-1"
                  />
                </button>
              </div>

              <div class="flex items-center gap-3">
                <span class="hidden sm:inline yoao-home-mono text-[11px] text-home-ink-4">
                  {{ activeTab.filename }}
                </span>
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 yoao-home-mono text-[11px] cursor-pointer transition-colors"
                  :class="copied ? 'text-home-signal' : 'text-home-ink-2 hover:text-home-ink-1'"
                  :style="{ boxShadow: 'var(--yoao-home-ghost-ring)' }"
                  @click="handleCopy"
                >
                  <Check v-if="copied" :size="12" aria-hidden="true" />
                  <Copy v-else :size="12" aria-hidden="true" />
                  <span>{{ copied ? "已复制" : "复制" }}</span>
                </button>
              </div>
            </div>

            <pre
              :id="`terminal-panel-${activeTab.id}`"
              role="tabpanel"
              :aria-labelledby="`terminal-tab-${activeTab.id}`"
              class="m-0 overflow-x-auto bg-home-surface p-5 yoao-home-mono text-[12.5px] leading-[1.72]"
            ><code><div
              v-for="(line, idx) in activeTab.lines"
              :key="`${activeTab.id}-${idx}`"
              class="min-h-[1.4em] whitespace-pre"
            ><template v-if="line.kind === 'command'"><span class="mr-2 text-home-ink-1" aria-hidden="true">▲</span><span class="text-home-ink-1">{{ line.text }}</span></template><template v-else-if="line.kind === 'success'"><span class="mr-2 text-home-signal" aria-hidden="true">✓</span><span class="text-home-ink-2">{{ line.text }}</span></template><span v-else-if="line.kind === 'output'" class="pl-[18px] text-home-ink-3">{{ line.text }}</span><span v-else-if="line.kind === 'comment'" class="text-home-ink-4">{{ line.text }}</span><span v-else class="text-home-ink-1">{{ line.text }}</span></div></code></pre>
          </div>
        </div>
      </div>
    </Motion>
  </section>
</template>
