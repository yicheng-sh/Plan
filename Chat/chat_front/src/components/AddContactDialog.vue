<template>
  <el-dialog
    :model-value="modelValue"
    :title="t('addContact.title')"
    width="440px"
    @update:model-value="$emit('update:modelValue', $event)"
    @closed="resetState"
  >
    <div class="add-mode-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="mode-tab-btn"
        :class="{ active: activeMode === 'search' }"
        data-testid="tab-exact-search"
        @click="switchMode('search')"
      >
        <ChatIcon name="search" :size="14" />
        <span>{{ t('addContact.tabSearch') }}</span>
      </button>
      <button
        type="button"
        role="tab"
        class="mode-tab-btn"
        :class="{ active: activeMode === 'my-qr' }"
        data-testid="tab-my-qr"
        @click="switchMode('my-qr')"
      >
        <ChatIcon name="qr-code" :size="14" />
        <span>{{ t('addContact.tabMyQr') }}</span>
      </button>
      <button
        type="button"
        role="tab"
        class="mode-tab-btn"
        :class="{ active: activeMode === 'scan-qr' }"
        data-testid="tab-scan-qr"
        @click="switchMode('scan-qr')"
      >
        <ChatIcon name="camera" :size="14" />
        <span>{{ t('addContact.tabScanQr') }}</span>
      </button>
    </div>

    <Transition name="mode-panel-fade" mode="out-in">
      <!-- 模式 1：精确用户名搜索 -->
      <div v-if="activeMode === 'search'" key="mode-search" class="mode-panel">
        <p class="search-tip">{{ t('addContact.tip') }}</p>

        <div class="search-row">
          <el-input
            ref="usernameInputRef"
            v-model="usernameInput"
            :placeholder="t('addContact.placeholder')"
            clearable
            @keyup.enter="onSearchKeyup"
          />
          <el-button type="primary" :loading="searching" @click="handleSearch">
            {{ t('common.search') }}
          </el-button>
        </div>

        <Transition name="result-pop">
          <div v-if="errorMsg" class="result-notice">
            {{ errorMsg }}
          </div>
        </Transition>

        <Transition name="result-pop">
          <div v-if="foundUser" class="found-card-wrap">
            <div class="found-card">
              <UserAvatar
                :src="foundUser.avatar_url"
                :name="foundUser.nickname || foundUser.username"
                :seed="foundUser.id"
                :size="46"
              />
              <div class="found-meta">
                <div class="found-name">{{ foundUser.nickname }}</div>
                <div class="found-username">@{{ foundUser.username }}</div>
                <div v-if="foundUser.bio" class="found-bio">{{ foundUser.bio }}</div>
              </div>
              <el-button
                v-if="!isSelf"
                type="primary"
                size="small"
                data-testid="found-action-btn"
                :loading="adding"
                @click="handleAddContact"
              >
                {{ alreadyContact ? t('addContact.sendMessage') : t('addContact.sendRequest') }}
              </el-button>
              <span v-else class="self-tag">{{ t('addContact.selfTag') }}</span>
            </div>

            <el-input
              v-if="!isSelf && !alreadyContact"
              v-model="requestMessage"
              maxlength="120"
              show-word-limit
              class="request-note-input"
              data-testid="friend-request-note-input"
              :placeholder="t('addContact.requestMessagePlaceholder')"
              @keyup.enter="onNoteKeyup"
            />
          </div>
        </Transition>
      </div>

      <!-- 模式 2：我的加好友二维码名片 -->
      <div v-else-if="activeMode === 'my-qr'" key="mode-my-qr" class="mode-panel my-qr-panel">
        <div v-if="currentUser" class="my-qr-card" data-testid="my-qr-card">
          <div class="my-qr-profile">
            <UserAvatar
              :src="currentUser.avatar_url"
              :name="currentUser.nickname || currentUser.username"
              :seed="currentUser.id"
              :size="44"
            />
            <div class="my-qr-meta">
              <div class="found-name">{{ currentUser.nickname || currentUser.username }}</div>
              <div class="found-username">@{{ currentUser.username }}</div>
            </div>
            <span class="qr-e2ee-tag">
              <ChatIcon name="shield-verified" :size="13" />
              <span>E2EE</span>
            </span>
          </div>

          <div class="my-qr-frame">
            <img
              v-if="myQrDataUrl"
              :src="myQrDataUrl"
              :alt="currentUser.username"
              class="my-qr-img"
              data-testid="my-contact-qr-img"
            >
          </div>

          <p class="my-qr-hint">{{ t('addContact.myQrHint') }}</p>

          <div class="my-qr-actions">
            <button
              type="button"
              class="qr-pill-btn"
              :class="{ 'is-copied': qrUriCopied }"
              data-testid="copy-qr-uri-btn"
              @click="handleCopyMyQrUri"
            >
              <ChatIcon :name="qrUriCopied ? 'check' : 'copy'" :size="14" />
              <span>{{ qrUriCopied ? t('common.copied') : t('addContact.copyQrUriBtn') }}</span>
            </button>
            <button
              type="button"
              class="qr-pill-btn primary"
              data-testid="save-qr-img-btn"
              :disabled="!myQrDataUrl"
              @click="handleSaveMyQrImage"
            >
              <ChatIcon name="download" :size="14" />
              <span>{{ t('addContact.saveQrImgBtn') }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 模式 3：摄像头扫码 / 本地相册识图 / 口令解析 -->
      <div v-else key="mode-scan-qr" class="mode-panel scan-qr-panel">
        <input
          ref="qrImageInputRef"
          type="file"
          accept="image/*"
          class="hidden-file-input"
          data-testid="qr-image-file-input"
          @change="handleQrImagePicked"
        >

        <div v-if="cameraScanning" class="camera-viewfinder-wrap" data-testid="camera-viewfinder">
          <video
            ref="cameraVideoRef"
            autoplay
            muted
            playsinline
            webkit-playsinline="true"
            class="camera-video"
          />
          <span class="scan-reticle" aria-hidden="true" />
        </div>

        <div class="scan-actions-row">
          <button
            v-if="detectorSupported"
            type="button"
            class="qr-pill-btn"
            :class="{ primary: !cameraScanning }"
            data-testid="toggle-camera-scan-btn"
            @click="toggleCameraScan"
          >
            <ChatIcon :name="cameraScanning ? 'x' : 'camera'" :size="15" />
            <span>{{ cameraScanning ? t('addContact.scanCameraStop') : t('addContact.scanCameraStart') }}</span>
          </button>

          <button
            v-if="detectorSupported"
            type="button"
            class="qr-pill-btn"
            data-testid="pick-qr-image-btn"
            @click="qrImageInputRef?.click()"
          >
            <ChatIcon name="image" :size="15" />
            <span>{{ t('addContact.scanPickImage') }}</span>
          </button>
        </div>

        <p v-if="!detectorSupported" class="detector-fallback-tip">
          {{ t('addContact.scanDetectorUnsupported') }}
        </p>

        <div class="paste-uri-row">
          <el-input
            v-model="pasteUriInput"
            clearable
            data-testid="paste-qr-uri-input"
            :placeholder="t('addContact.scanPastePlaceholder')"
            @keyup.enter="handleResolvePastedUri"
          />
          <el-button
            type="primary"
            data-testid="resolve-qr-uri-btn"
            @click="handleResolvePastedUri"
          >
            {{ t('addContact.scanPasteBtn') }}
          </el-button>
        </div>

        <Transition name="result-pop">
          <div v-if="scanErrorMsg" class="result-notice">
            {{ scanErrorMsg }}
          </div>
        </Transition>
      </div>
    </Transition>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { useI18n } from 'vue-i18n';
import type { InputInstance } from 'element-plus';
import { ElMessage } from 'element-plus';
import ChatIcon from '@/components/ChatIcon.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import { searchUserByExactUsername } from '@/api/contact';
import { extractApiErrorMessage } from '@/api/http';
import {
  buildContactQrUri,
  decodeQrFromImageBlob,
  detectQrFromVideoFrame,
  generateContactQrDataUrl,
  isQrBarcodeDetectorSupported,
  parseContactQrInput
} from '@/utils/contactQr';
import type { UserProfile } from '@/types/auth';
import type {
  ContactItem,
  CreateFriendRequestResponse,
  PublicUserSummary
} from '@/types/contact';
import { logger } from '@/utils/logger';

export type AddContactDialogMode = 'search' | 'my-qr' | 'scan-qr';

const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    initialMode?: AddContactDialogMode;
  }>(),
  {
    initialMode: 'search'
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'added', contact: ContactItem): void;
}>();

const { t } = useI18n();
const store = useStore();
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

const activeMode = ref<AddContactDialogMode>('search');
const usernameInputRef = ref<InputInstance>();
const usernameInput = ref('');
const requestMessage = ref('');
const searching = ref(false);
const adding = ref(false);
const errorMsg = ref('');
const foundUser = ref<PublicUserSummary | null>(null);

// QR generation & scan state
const myQrDataUrl = ref('');
const pasteUriInput = ref('');
const scanErrorMsg = ref('');
const cameraScanning = ref(false);
const qrUriCopied = ref(false);
const detectorSupported = isQrBarcodeDetectorSupported();
const qrImageInputRef = ref<HTMLInputElement | null>(null);
const cameraVideoRef = ref<HTMLVideoElement | null>(null);
let cameraStream: MediaStream | null = null;
let scanPollTimer: ReturnType<typeof setInterval> | null = null;
let qrCopiedTimer: ReturnType<typeof setTimeout> | null = null;

const currentUser = computed(() => store.getters.currentUser as UserProfile | null);
const isSelf = computed(() => Boolean(foundUser.value && currentUser.value?.id === foundUser.value.id));
const alreadyContact = computed(() => {
  if (!foundUser.value) return false;
  const contacts = store.state.contacts as ContactItem[];
  return contacts.some((c) => c.peer_id === foundUser.value?.id);
});

watch(
  () => [props.modelValue, props.initialMode] as const,
  ([open, mode]) => {
    if (open) {
      switchMode(mode);
    } else {
      stopCameraScan();
    }
  },
  { immediate: true }
);

function switchMode(mode: AddContactDialogMode): void {
  if (mode !== 'scan-qr') {
    stopCameraScan();
  }
  activeMode.value = mode;
  scanErrorMsg.value = '';
  if (mode === 'my-qr') {
    void ensureMyQrGenerated();
  } else if (mode === 'search' && props.modelValue) {
    void nextTick(() => {
      usernameInputRef.value?.focus?.();
    });
  }
}

async function ensureMyQrGenerated(): Promise<void> {
  const me = currentUser.value;
  if (!me?.username) return;
  try {
    myQrDataUrl.value = await generateContactQrDataUrl(me.username);
  } catch (err) {
    logger.warn('contact_qr', 'generate', '生成个人二维码名片失败', undefined, err);
  }
}

async function handleCopyMyQrUri(): Promise<void> {
  const me = currentUser.value;
  if (!me?.username) return;
  try {
    await navigator.clipboard.writeText(buildContactQrUri(me.username));
    qrUriCopied.value = true;
    if (qrCopiedTimer) clearTimeout(qrCopiedTimer);
    qrCopiedTimer = setTimeout(() => {
      qrCopiedTimer = null;
      qrUriCopied.value = false;
    }, 1600);
    ElMessage.success(t('addContact.qrUriCopied'));
  } catch {
    ElMessage.warning(t('common.clipboardDenied'));
  }
}

function handleSaveMyQrImage(): void {
  const me = currentUser.value;
  if (!myQrDataUrl.value || !me?.username) return;
  const a = document.createElement('a');
  a.href = myQrDataUrl.value;
  a.download = `cipherchat-${me.username}-qr.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function stopCameraScan(): void {
  if (scanPollTimer !== null) {
    clearInterval(scanPollTimer);
    scanPollTimer = null;
  }
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) {
      track.stop();
    }
    cameraStream = null;
  }
  if (cameraVideoRef.value) {
    cameraVideoRef.value.srcObject = null;
  }
  cameraScanning.value = false;
}

async function toggleCameraScan(): Promise<void> {
  if (cameraScanning.value) {
    stopCameraScan();
    return;
  }
  scanErrorMsg.value = '';
  if (!navigator.mediaDevices?.getUserMedia) {
    scanErrorMsg.value = t('addContact.scanCameraDenied');
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false
    });
    cameraScanning.value = true;
    await Promise.resolve();
    if (cameraVideoRef.value && cameraStream) {
      cameraVideoRef.value.srcObject = cameraStream;
    }
    scanPollTimer = setInterval(() => {
      const videoEl = cameraVideoRef.value;
      if (!videoEl || !cameraScanning.value) return;
      void detectQrFromVideoFrame(videoEl)
        .then((username) => {
          if (username) {
            stopCameraScan();
            applyResolvedUsername(username);
          }
        })
        .catch(() => {
          // ignore transient frame decode error
        });
    }, 320);
  } catch (err) {
    stopCameraScan();
    scanErrorMsg.value = t('addContact.scanCameraDenied');
    logger.warn('contact_qr', 'camera_scan', '打开扫码摄像头失败', undefined, err);
  }
}

async function handleQrImagePicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  scanErrorMsg.value = '';
  try {
    const username = await decodeQrFromImageBlob(file);
    if (!username) {
      scanErrorMsg.value = t('addContact.scanDecodeFailed');
      return;
    }
    applyResolvedUsername(username);
  } catch (err) {
    scanErrorMsg.value = t('addContact.scanDecodeFailed');
    logger.warn('contact_qr', 'decode_image', '从图片解码二维码失败', undefined, err);
  }
}

function handleResolvePastedUri(): void {
  scanErrorMsg.value = '';
  const username = parseContactQrInput(pasteUriInput.value);
  if (!username) {
    scanErrorMsg.value = t('addContact.invalidUsername');
    return;
  }
  pasteUriInput.value = '';
  applyResolvedUsername(username);
}

function applyResolvedUsername(username: string): void {
  activeMode.value = 'search';
  usernameInput.value = username;
  void handleSearch();
}

function isImeKeyboardEvent(event: Event): boolean {
  const kb = event as KeyboardEvent;
  return Boolean(kb.isComposing || kb.key === 'Process' || kb.keyCode === 229);
}

function onSearchKeyup(event: Event): void {
  if (isImeKeyboardEvent(event) || searching.value) return;
  void handleSearch();
}

function onNoteKeyup(event: Event): void {
  if (isImeKeyboardEvent(event) || adding.value) return;
  void handleAddContact();
}

function resetState(): void {
  stopCameraScan();
  activeMode.value = props.initialMode;
  usernameInput.value = '';
  requestMessage.value = '';
  pasteUriInput.value = '';
  errorMsg.value = '';
  scanErrorMsg.value = '';
  foundUser.value = null;
  qrUriCopied.value = false;
}

onBeforeUnmount(() => {
  stopCameraScan();
  if (qrCopiedTimer) clearTimeout(qrCopiedTimer);
});

async function handleSearch(): Promise<void> {
  errorMsg.value = '';
  foundUser.value = null;
  const exact = usernameInput.value.trim();
  if (!USERNAME_PATTERN.test(exact)) {
    errorMsg.value = t('addContact.invalidUsername');
    return;
  }

  searching.value = true;
  try {
    foundUser.value = await searchUserByExactUsername(exact);
    logger.info('contact', 'search_user', '精确搜索用户成功', { peer_id: foundUser.value.id });
  } catch (err) {
    errorMsg.value = extractApiErrorMessage(err, t('addContact.notFound'));
    logger.warn('contact', 'search_user', '精确搜索用户未命中或失败', { username: exact }, err);
  } finally {
    searching.value = false;
  }
}

async function handleAddContact(): Promise<void> {
  if (!foundUser.value) return;
  adding.value = true;
  try {
    if (alreadyContact.value) {
      const contacts = store.state.contacts as ContactItem[];
      const existing = contacts.find((c) => c.peer_id === foundUser.value?.id);
      if (existing) {
        await store.dispatch('openConversationForContact', existing);
        emit('added', existing);
      }
      emit('update:modelValue', false);
      return;
    }

    const res = (await store.dispatch('sendFriendRequest', {
      to_user_id: foundUser.value.id,
      message: requestMessage.value.trim()
    })) as CreateFriendRequestResponse;

    if (res.auto_accepted && res.contact) {
      ElMessage.success(t('addContact.requestAutoAccepted'));
      emit('added', res.contact);
    } else {
      ElMessage.success(
        t('addContact.requestSentSuccess', {
          name: foundUser.value.nickname || foundUser.value.username
        })
      );
    }
    emit('update:modelValue', false);
  } catch (err) {
    ElMessage.error(extractApiErrorMessage(err, t('addContact.addFailed')));
    logger.warn('contact', 'send_friend_request', '发送好友申请失败', { peer_id: foundUser.value.id }, err);
  } finally {
    adding.value = false;
  }
}
</script>

<style scoped lang="less">
@import '@/styles/variables.less';

.add-mode-tabs {
  display: flex;
  gap: 4px;
  padding: 3px;
  margin-bottom: 14px;
  border-radius: 12px;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
}

.mode-tab-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: none;
  background: transparent;
  padding: 6px 8px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 600;
  color: @text-secondary;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    color @dur-fast ease,
    box-shadow @dur-fast ease;

  &:hover {
    color: @text-primary;
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.active {
    background-color: @seg-active-bg;
    color: @text-primary;
    box-shadow: @seg-active-shadow;
  }
}

.search-tip {
  margin: 0 0 14px;
  font-size: 12.5px;
  color: @text-secondary;
  line-height: 1.55;
}

.search-row,
.paste-uri-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.result-notice {
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: @radius-md;
  background-color: @burn-bg;
  color: @burn-color;
  font-size: 12.5px;
  font-weight: 500;
}

.found-card-wrap {
  margin-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.found-card {
  padding: 14px 16px;
  border: 1px solid @glass-border;
  border-radius: @radius-lg;
  background: linear-gradient(135deg, @bg-surface 0%, @bg-subtle 100%);
  box-shadow: @bubble-shadow;
  display: flex;
  align-items: center;
  gap: 12px;
}

.request-note-input {
  width: 100%;
}

.found-meta,
.my-qr-meta {
  flex: 1;
  min-width: 0;
}

.found-name {
  font-size: 14.5px;
  font-weight: 700;
  color: @text-primary;
}

.found-username {
  margin-top: 1px;
  font-size: 12px;
  color: @text-secondary;
}

.found-bio {
  margin-top: 4px;
  font-size: 12px;
  color: @text-muted;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.self-tag {
  font-size: 12px;
  font-weight: 600;
  color: @text-muted;
  padding: 4px 10px;
  border-radius: 999px;
  background-color: @bg-subtle;
}

.my-qr-card {
  padding: 16px;
  border-radius: @radius-lg;
  border: 1px solid @glass-border;
  background: linear-gradient(145deg, @bg-surface 0%, @bg-subtle 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.my-qr-profile {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
}

.qr-e2ee-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  background-color: @verified-bg;
  color: @verified-color;
  font-size: 11px;
  font-weight: 700;
}

.my-qr-frame {
  padding: 12px;
  border-radius: 16px;
  background-color: #ffffff;
  border: 1px solid @glass-border;
  box-shadow: @bubble-shadow;
}

.my-qr-img {
  width: 210px;
  height: 210px;
  display: block;
}

.my-qr-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
  text-align: center;
}

.my-qr-actions,
.scan-actions-row {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.scan-qr-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.qr-pill-btn {
  flex: 1 1 140px;
  height: 36px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid @border-color;
  background-color: @bg-surface;
  color: @text-primary;
  font-size: 12.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  transition:
    background-color @dur-fast ease,
    border-color @dur-fast ease,
    color @dur-fast ease,
    transform @dur-fast @ease-spring;

  &:hover:not(:disabled) {
    background-color: @bg-hover;
  }

  &:active:not(:disabled) {
    transform: scale(0.97);
  }

  &:focus-visible {
    outline: 2px solid @accent-color;
    outline-offset: 2px;
  }

  &.primary {
    border-color: transparent;
    background: linear-gradient(135deg, #3478f6 0%, #2563eb 100%);
    color: #ffffff;
  }

  &.is-copied {
    border-color: rgba(16, 185, 129, 0.38);
    background-color: @verified-bg;
    color: @verified-color;
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
}

.hidden-file-input {
  display: none;
}

.camera-viewfinder-wrap {
  position: relative;
  width: 100%;
  height: 220px;
  border-radius: 16px;
  overflow: hidden;
  background-color: #000000;
  border: 1px solid @glass-border;
}

.camera-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.scan-reticle {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 148px;
  height: 148px;
  transform: translate(-50%, -50%);
  border-radius: 18px;
  border: 2px solid rgba(16, 185, 129, 0.85);
  box-shadow: 0 0 0 999px rgba(10, 15, 28, 0.36);
  overflow: hidden;
  pointer-events: none;

  &::after {
    content: '';
    position: absolute;
    left: 10px;
    right: 10px;
    top: 8px;
    height: 2px;
    border-radius: 999px;
    background: linear-gradient(90deg, transparent, #34d399, transparent);
    box-shadow: 0 0 10px rgba(16, 185, 129, 0.65);
    animation: qr-laser-sweep 2.1s ease-in-out infinite;
  }
}

@keyframes qr-laser-sweep {
  0%,
  100% {
    transform: translateY(0);
    opacity: 0.45;
  }
  50% {
    transform: translateY(126px);
    opacity: 1;
  }
}

.mode-panel-fade-enter-active {
  transition:
    opacity 150ms @ease-out-expo,
    transform 150ms @ease-out-expo;
}

.mode-panel-fade-leave-active {
  transition: opacity 95ms ease;
}

.mode-panel-fade-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.mode-panel-fade-leave-to {
  opacity: 0;
}

.detector-fallback-tip {
  margin: 0;
  padding: 9px 12px;
  border-radius: @radius-md;
  background-color: @bg-subtle;
  border: 1px solid @border-subtle;
  font-size: 12px;
  line-height: 1.5;
  color: @text-secondary;
}

@media (max-width: 480px) {
  .found-card {
    flex-wrap: wrap;
  }

  .found-card > .el-button,
  .found-card > .self-tag {
    margin-left: auto;
  }
}

.result-pop-enter-active {
  transition:
    opacity @dur-base @ease-out-expo,
    transform @dur-base @ease-out-expo;
}

.result-pop-leave-active {
  transition:
    opacity @dur-fast ease,
    transform @dur-fast ease;
}

.result-pop-enter-from,
.result-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.985);
}
</style>
