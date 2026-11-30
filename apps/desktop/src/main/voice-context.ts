const sentenceLimit = 60;

/** 只保留当前助手会话的未消费转写。会话历史由 Pi 保存已经注入的内容。 */
export function createVoiceContext() {
  let id: string | undefined;
  let recent: { cursor: number; text: string }[] = [];
  let next = 0;
  let consumed = 0;

  return {
    add(conversationId: string, sentences: readonly string[]) {
      if (id !== conversationId) {
        id = conversationId;
        recent = [];
      }

      for (const text of sentences) {
        recent.push({ cursor: ++next, text });
      }

      recent = recent.slice(-sentenceLimit);
    },
    read(conversationId: string) {
      if (id !== conversationId) {
        return undefined;
      }

      const batch = recent.filter(sentence => sentence.cursor > consumed);
      const last = batch.at(-1);

      if (!last) {
        return undefined;
      }

      return {
        sentences: batch.map(sentence => sentence.text),
        commit() {
          // 确认旧批次时，仍保留识别过程中刚到的新句子。
          consumed = Math.max(consumed, last.cursor);
          recent = recent.filter(sentence => sentence.cursor > consumed);
        },
      };
    },
    clear() {
      recent = [];
    },
  };
}
