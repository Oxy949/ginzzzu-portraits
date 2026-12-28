// features/portraitConfig.js
import { MODULE_ID, FLAG_DISPLAY_NAME, FLAG_CUSTOM_EMOTIONS, EMOTION_MOTIONS, EMOTION_COLORS, FLAG_SHOW_STANDARD_EMOTIONS, FLAG_PORTRAIT_HEIGHT_MULTIPLIER, FLAG_PORTRAIT_VERTICAL_OFFSET_PERCENT, FLAG_PORTRAIT_CUSTOM_IMAGE, FLAG_PORTRAIT_BREATHING_MULTIPLIER, FLAG_PORTRAIT_EMOTION, FLAG_EMOTION_HEIGHT_MULTIPLIER } from "../core/constants.js";
import { getCustomEmotions } from "./custom-emotions.js";
import { normalizePortraitOffsetPercent } from "../core/portraitOffsets.js";

const PORTRAIT_CONFIG_TEMPLATE = `modules/${MODULE_ID}/templates/portrait-config.hbs`;
const PORTRAIT_EMOTION_TEMPLATE = `modules/${MODULE_ID}/templates/portrait-config-emotion-item.hbs`;


const isGM = () => !!game.user?.isGM;

/**
 * Окно конфигурации портрета для конкретного актёра.
 * Вариант с нормальным шаблоном и ресайзящимся диалогом.
 */
export async function configurePortrait(ev, actorSheet) {
  if (!isGM()) return;
  ev?.preventDefault?.();

  const actor = actorSheet?.actor ?? actorSheet?.document ?? actorSheet;
  if (!actor) {
    console.warn("[threeO-portraits] configurePortrait: actor not found", actorSheet);
    return;
  }

  // Текущее кастомное имя из флага
  const currentRaw  = foundry.utils.getProperty(actor, FLAG_DISPLAY_NAME);
  const currentName = typeof currentRaw === "string" ? currentRaw : "";

  const label = game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.label");
  const notes = game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.note");
  const title = game.i18n.format("GINZZZUPORTRAITS.PortraitConfig.title", { name: actor.name });

  // Per-actor option: show/hide standard emotions in toolbar (default: true)
  const showStandardRaw      = foundry.utils.getProperty(actor, FLAG_SHOW_STANDARD_EMOTIONS);
  const showStandardEmotions = (showStandardRaw !== false); // undefined / true -> показываем

  // Текущие кастомные эмоции
  const customEmotions = (getCustomEmotions(actor) ?? []).map(emotion => ({
    ...emotion,
    verticalOffsetPercent: normalizePortraitOffsetPercent(emotion.verticalOffsetPercent)
  }));

  // Варианты цветкора – сначала пробуем спросить у GinzzzuPortraitEmotions,
  // при неудаче откатываемся к своим пресетам.
  const emotionApi = globalThis.GinzzzuPortraitEmotions;
  let colorPresetOptions = [];
  try {
    if (emotionApi?.getStandardEmotionColorOptions) {
      colorPresetOptions = emotionApi.getStandardEmotionColorOptions();
    }
  } catch (e) {
    console.error(`[${MODULE_ID}] Failed to get standard emotion color options`, e);
  }
  if (!Array.isArray(colorPresetOptions) || colorPresetOptions.length === 0) {
    colorPresetOptions = Object.values(EMOTION_COLORS ?? {});
  }

  const motionOptions = Object.values(EMOTION_MOTIONS ?? {});
  const colorOptions  = colorPresetOptions;

  // Получаем текущий множитель высоты портрета
  const currentHeightMultiplierRaw = foundry.utils.getProperty(actor, FLAG_PORTRAIT_HEIGHT_MULTIPLIER);
  const currentHeightMultiplier = typeof currentHeightMultiplierRaw === "number" ? currentHeightMultiplierRaw : 1;

  const currentVerticalOffsetPercent = normalizePortraitOffsetPercent(
    foundry.utils.getProperty(actor, FLAG_PORTRAIT_VERTICAL_OFFSET_PERCENT)
  );

  const currentBreathingMultiplierRaw = foundry.utils.getProperty(actor, FLAG_PORTRAIT_BREATHING_MULTIPLIER);
  const currentBreathingMultiplier = typeof currentBreathingMultiplierRaw === "number" ? currentBreathingMultiplierRaw : 1;

  // Получаем кастомное изображение портрета
  const currentCustomImageRaw = foundry.utils.getProperty(actor, FLAG_PORTRAIT_CUSTOM_IMAGE);
  const currentCustomImage = typeof currentCustomImageRaw === "string" ? currentCustomImageRaw : "";

  const templateData = {
    MODULE_ID,

    // Текст
    label,
    notes,
    portraitHeightMultiplierLabel: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitHeightMultiplier"),
    portraitHeightMultiplierHint: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitHeightMultiplierHint"),
    portraitVerticalOffsetPercentLabel: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitVerticalOffsetPercent"),
    portraitVerticalOffsetPercentHint: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitVerticalOffsetPercentHint"),
    portraitBreathingMultiplierLabel: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitBreathingMultiplier"),
    portraitBreathingMultiplierHint: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitBreathingMultiplierHint"),
    portraitCustomImageLabel: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitCustomImage"),
    portraitCustomImagePlaceholder: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitCustomImagePlaceholder"),
    portraitCustomImageButtonHint: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitCustomImageButtonHint"),
    portraitCustomImageHint: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.portraitCustomImageHint"),
    customEmotionsLabel: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.customEmotionsLabel"),
    showStandardLabel:   game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.showStandardEmotions"),
    addEmotionLabel:     game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.addEmotion"),

    // Поля
    displayName: currentName,
    placeholder: actor.name ?? "",
    portraitHeightMultiplier: currentHeightMultiplier,
    portraitVerticalOffsetPercent: currentVerticalOffsetPercent,
    portraitBreathingMultiplier: currentBreathingMultiplier,
    portraitCustomImage: currentCustomImage,
    showStandardEmotions,

    // Списки
    emotions: customEmotions,
    motions:  motionOptions,
    colors:   colorOptions
  };


  // Рендерим нормальный шаблон
  const content = await renderTemplate(PORTRAIT_CONFIG_TEMPLATE, templateData);

  // Диалог с изменяемой шириной (адаптируется к окну и ресайзится мышкой)
  const viewportWidth = window.innerWidth || 960;
  const dialogWidth   = Math.max(280, Math.min(viewportWidth - 80, 900));

  return new Promise((resolve) => {
    let isResolved = false;
    let restoreSelectedEditor = () => {};
    let themeObserver = null;
    let themeMediaQuery = null;
    let themeMediaHandler = null;

    const dialog = new Dialog({
      title,
      content,
      buttons: {
        clear: {
          icon: '<i class="fas fa-eraser"></i>',
          label: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.clear"),
          callback: async () => {
            if (isResolved) return;
            isResolved = true;
            await actor.unsetFlag(MODULE_ID, "displayName");
            resolve();
          }
        },
        save: {
          icon: '<i class="fas fa-save"></i>',
          label: game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.save"),
          callback: async (html) => {
            if (isResolved) return;
            isResolved = true;

            try {
              // Save all flags together: one network write and one actor-hook
              // pass, with no intermediate height, image or toolbar states.
              const updates = {};
              // Save display name
              const input = html.find('input[name="displayName"]').val();
              const value = String(input ?? "").trim();

              updates[FLAG_DISPLAY_NAME] = value || null;

              // Save portrait height multiplier
              const heightInput = html.find('input[name="portraitHeightMultiplier"]').val();
              const heightValue = Number(heightInput ?? 1);
              if (Number.isFinite(heightValue) && heightValue >= 0) {
                updates[FLAG_PORTRAIT_HEIGHT_MULTIPLIER] = heightValue;
              } else {
                updates[FLAG_PORTRAIT_HEIGHT_MULTIPLIER] = null;
              }

              const breathingInput = html.find('input[name="portraitBreathingMultiplier"]').val();
              const breathingValue = Number(breathingInput ?? 1);
              if (Number.isFinite(breathingValue) && breathingValue >= 0) {
                updates[FLAG_PORTRAIT_BREATHING_MULTIPLIER] = breathingValue;
              } else {
                updates[FLAG_PORTRAIT_BREATHING_MULTIPLIER] = null;
              }

              updates[FLAG_PORTRAIT_VERTICAL_OFFSET_PERCENT] = normalizePortraitOffsetPercent(
                html.find('input[name="portraitVerticalOffsetPercent"]').val()
              );

              // Save custom portrait image
              const customImageInput = html.find('input[name="portraitCustomImage"]').val();
              const customImageValue = String(customImageInput ?? "").trim();
              
              updates[FLAG_PORTRAIT_CUSTOM_IMAGE] = customImageValue || null;

              // Save "show standard emotions" toggle (default true)
              const showStd = html.find('input[name="showStandardEmotions"]').is(':checked');
              updates[FLAG_SHOW_STANDARD_EMOTIONS] = !!showStd;

              // Save custom emotions
              restoreSelectedEditor();
              const emotionItems = html.find('.ginzzzu-emotion-item');
              const emotions = [];
              let activeSavedIndex = null;
              let hadActiveCustom = false;

              emotionItems.each((idx, elem) => {
                const $elem          = $(elem);
                const isActive      = $elem.hasClass('is-active-emotion');
                if (isActive) hadActiveCustom = true;
                const emoji          = String($elem.find('input.emotion-emoji').val() ?? "").trim();
                const name           = String($elem.find('input.emotion-name').val() ?? "").trim();
                const displayName    = String($elem.find('input.emotion-display-name').val() ?? "").trim();
                const imagePath      = String($elem.find('input.emotion-path').val() ?? "").trim();
                const animation      = String($elem.find('select.emotion-animation').val() ?? "none");
                const colorIntensity = String($elem.find('select.emotion-color').val() ?? "none");
                const heightMultiplier = Number($elem.find('input.emotion-height-multiplier').val() ?? 1);
                const verticalOffsetPercent = normalizePortraitOffsetPercent($elem.find('input.emotion-vertical-offset').val());

                // Принимаем эмоцию, если заполнено хоть что-то осмысленное
                const hasAny =
                  emoji.length > 0 ||
                  name.length > 0 ||
                  displayName.length > 0 ||
                  imagePath.length > 0;

                if (hasAny) {
                  if (isActive) activeSavedIndex = emotions.length;
                  emotions.push({ emoji, name, displayName, imagePath, animation, colorIntensity, heightMultiplier, verticalOffsetPercent });
                }
              });

              updates[FLAG_CUSTOM_EMOTIONS] = emotions;
              if (html.find('.emotion-base-row.is-active-emotion').length || hadActiveCustom) {
                updates[FLAG_PORTRAIT_EMOTION] = activeSavedIndex === null ? null : `custom_${activeSavedIndex}`;
                const activeHeight = Number(emotions[activeSavedIndex]?.heightMultiplier);
                updates[FLAG_EMOTION_HEIGHT_MULTIPLIER] = activeSavedIndex === null
                  ? null
                  : (Number.isFinite(activeHeight) && activeHeight >= 0 ? activeHeight : 1);
              }
              await actor.update(updates);
            } catch (err) {
              console.error(
                `[${MODULE_ID}] Failed to save portrait config for ${actor.name}`,
                err
              );
              ui.notifications?.error?.(
                game.i18n.localize("GINZZZUPORTRAITS.PortraitConfig.saveError")
                  ?? "Failed to save portrait config"
              );
            }

            resolve();
          }
        }
      },
      default: "save",
      close: () => {
        themeObserver?.disconnect();
        themeMediaQuery?.removeEventListener?.('change', themeMediaHandler);
        if (!isResolved) {
          isResolved = true;
          resolve();
        }
      },
      render: (html) => {
        themeObserver?.disconnect();
        themeMediaQuery?.removeEventListener?.('change', themeMediaHandler);
        const dialogElement = $(dialog.element);
        dialogElement.addClass('ginzzzu-portrait-config-dialog');
        const themeKey = 'ginzzzu-portraits:portrait-config-theme';
        let theme = 'auto';
        try { theme = localStorage.getItem(themeKey) || 'auto'; } catch (_) {}
        if (!['auto', 'light', 'dark'].includes(theme)) theme = 'auto';
        const foundryTheme = () => {
          if (document.body.classList.contains('theme-dark')) return 'dark';
          if (document.body.classList.contains('theme-light')) return 'light';
          return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
        };
        const applyTheme = () => {
          const effectiveTheme = theme === 'auto' ? foundryTheme() : theme;
          dialogElement
            .attr('data-portrait-theme', effectiveTheme)
            .toggleClass('theme-dark', effectiveTheme === 'dark')
            .toggleClass('theme-light', effectiveTheme === 'light');
        };
        applyTheme();
        themeObserver = new MutationObserver(() => {
          if (theme === 'auto') applyTheme();
        });
        themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        themeMediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
        themeMediaHandler = () => {
          if (theme === 'auto') applyTheme();
        };
        themeMediaQuery?.addEventListener?.('change', themeMediaHandler);
        html.find('.portrait-theme-select').val(theme).on('change', function() {
          theme = String($(this).val());
          applyTheme();
          try { localStorage.setItem(themeKey, theme); } catch (_) {}
        });

        const fitDialogToActiveTab = () => {
          if (!dialogElement[0]?.isConnected) return;
          dialogElement.css('height', 'auto');
          dialogElement.find('.window-content').css('height', 'auto').scrollTop(0);
        };
        const tabs = html.find('.portrait-config-tab');
        tabs.on('click', function() {
          const tab = $(this).data('configTab');
          tabs.each((_, button) => {
            const active = $(button).data('configTab') === tab;
            $(button).toggleClass('is-active', active).attr('aria-selected', String(active));
          });
          html.find('.portrait-config-panel').each((_, panel) => {
            const active = $(panel).data('configPanel') === tab;
            $(panel).toggleClass('is-active', active).prop('hidden', !active);
          });
          fitDialogToActiveTab();
        });
        fitDialogToActiveTab();
        requestAnimationFrame(fitDialogToActiveTab);

        const emotionsList = html.find('.emotions-list');
        const detailPanel = html.find('.emotion-detail-panel');
        const baseEmotionButton = html.find('.emotion-base-row .emotion-activate-btn');
        const setActiveEmotion = ($button) => {
          html.find('.emotion-activate-btn')
            .removeClass('is-active')
            .attr('aria-pressed', 'false')
            .closest('.ginzzzu-emotion-item, .emotion-base-row')
            .removeClass('is-active-emotion');
          $button.addClass('is-active')
            .attr('aria-pressed', 'true')
            .closest('.ginzzzu-emotion-item, .emotion-base-row')
            .addClass('is-active-emotion');
        };
        const currentEmotionKey = foundry.utils.getProperty(actor, FLAG_PORTRAIT_EMOTION);
        const customMatch = /^custom_(\d+)$/.exec(String(currentEmotionKey ?? ''));
        if (customMatch) {
          const item = emotionsList.children('.ginzzzu-emotion-item').eq(Number(customMatch[1]));
          if (item.length) setActiveEmotion(item.find('.emotion-activate-btn'));
        } else if (currentEmotionKey == null || currentEmotionKey === 'none') {
          setActiveEmotion(baseEmotionButton);
        }
        html.on('click', '.emotion-activate-btn', function(e) {
          e.preventDefault();
          setActiveEmotion($(this));
        });
        let selectedEmotionItem = null;
        const updateEmotionCount = () => {
          html.find('.emotion-count').text(emotionsList.children('.ginzzzu-emotion-item').length);
        };
        const updateEmotionSummary = ($item, updateImage = false) => {
          const fields = selectedEmotionItem?.[0] === $item[0] ? detailPanel : $item;
          const name = String(fields.find('.emotion-name').val() ?? '').trim();
          const path = String(fields.find('.emotion-path').val() ?? '').trim();
          const fallback = game.i18n.localize('GINZZZUPORTRAITS.PortraitConfig.unnamedEmotion');
          $item.find('.emotion-list-name').text(name || fallback);
          $item.find('.emotion-list-path').text(path);
          $item.find('.emotion-select-btn').attr('title', name || fallback);
          const image = $item.find('.emotion-list-thumbnail');
          if (updateImage) {
            if (path) image.attr('src', path);
            else image.removeAttr('src');
          }
        };
        restoreSelectedEditor = () => {
          if (!selectedEmotionItem?.length) return;
          selectedEmotionItem.append(detailPanel.children('.emotion-content'));
          selectedEmotionItem.removeClass('is-selected');
          selectedEmotionItem = null;
        };
        const selectEmotionItem = ($item) => {
          if (!$item?.length || selectedEmotionItem?.[0] === $item[0]) return;
          restoreSelectedEditor();
          selectedEmotionItem = $item;
          $item.addClass('is-selected');
          detailPanel.append($item.children('.emotion-content'));
          detailPanel.find('.emotion-empty-state').hide();
          detailPanel.scrollTop(0);
        };
        html.on('click', '.emotion-select-btn', function(e) {
          e.preventDefault();
          selectEmotionItem($(this).closest('.ginzzzu-emotion-item'));
        });
        html.on('input change', '.emotion-name, .emotion-path', function(event) {
          if (selectedEmotionItem) {
            updateEmotionSummary(selectedEmotionItem, event.type === 'change' && $(this).is('.emotion-path'));
          }
        });

        const removeEmotionHandler = (e) => {
          e.preventDefault();
          const $item = $(e.currentTarget).closest('.ginzzzu-emotion-item');
          const replacement = $item.next('.ginzzzu-emotion-item').length
            ? $item.next('.ginzzzu-emotion-item')
            : $item.prev('.ginzzzu-emotion-item');
          const wasSelected = selectedEmotionItem?.[0] === $item[0];
          const wasActive = $item.hasClass('is-active-emotion');
          if (wasSelected) restoreSelectedEditor();
          $item.remove();
          if (wasActive) setActiveEmotion(baseEmotionButton);
          if (wasSelected && replacement.length) selectEmotionItem(replacement);
          if (!emotionsList.children('.ginzzzu-emotion-item').length) {
            detailPanel.find('.emotion-empty-state').show();
          }
          updateEmotionCount();
        };

        // Хэндлер перемещения эмоции вверх
        const moveEmotionUpHandler = (e) => {
          e.preventDefault();
          const $item = $(e.currentTarget).closest('.ginzzzu-emotion-item');
          const $prev = $item.prev('.ginzzzu-emotion-item');
          if ($prev.length > 0) {
            $prev.before($item);
          }
        };

        // Хэндлер перемещения эмоции вниз
        const moveEmotionDownHandler = (e) => {
          e.preventDefault();
          const $item = $(e.currentTarget).closest('.ginzzzu-emotion-item');
          const $next = $item.next('.ginzzzu-emotion-item');
          if ($next.length > 0) {
            $next.after($item);
          }
        };

        // Повесить обработчики на указанный корень
        const bindRemoveHandlers = (root) => {
          root.find('.emotion-remove-btn')
            .off('click.ginzzzuRemoveEmotion')
            .on('click.ginzzzuRemoveEmotion', removeEmotionHandler);
        };

        const bindMoveHandlers = (root) => {
          root.find('.emotion-move-up-btn')
            .off('click.ginzzzuMoveUp')
            .on('click.ginzzzuMoveUp', moveEmotionUpHandler);
          root.find('.emotion-move-down-btn')
            .off('click.ginzzzuMoveDown')
            .on('click.ginzzzuMoveDown', moveEmotionDownHandler);
        };

        // === НОВОЕ: выбор изображения через FilePicker ===
        const bindFilePickers = (root) => {
          root.find('.emotion-path-picker')
            .off('click.ginzzzuEmotionFile')
            .on('click.ginzzzuEmotionFile', async (e) => {
              e.preventDefault();

              const $btn   = $(e.currentTarget);
              const $input = $btn.closest('.emotion-content').find('.emotion-path');

              if ($input.length === 0) return;

              const current = $input.val() || "";

              const fp = new FilePicker({
                type: "image",
                current,
                callback: (path) => {
                  $input.val(path);
                  // чтобы твоя логика сохранения на change тоже отработала
                  $input.trigger("change");
                }
              });

              fp.render(true);
            });
        };

        // Binding for custom portrait image FilePicker
        const bindPortraitImagePicker = (root) => {
          root.find('.portrait-custom-image-picker')
            .off('click.ginzzzuPortraitFile')
            .on('click.ginzzzuPortraitFile', async (e) => {
              e.preventDefault();

              const $btn   = $(e.currentTarget);
              const $input = $btn.siblings('input[name="portraitCustomImage"]');

              if ($input.length === 0) return;

              const current = $input.val() || "";

              const fp = new FilePicker({
                type: "image",
                current,
                callback: (path) => {
                  $input.val(path);
                  $input.trigger("change");
                }
              });

              fp.render(true);
            });
        };

        // Уже отрендеренные эмоции
        bindRemoveHandlers(html);
        bindMoveHandlers(html);
        bindFilePickers(html);
        bindPortraitImagePicker(html);
        selectEmotionItem(emotionsList.children('.ginzzzu-emotion-item').first());

        // Delegation also covers emotion sliders added after the dialog opens.
        html.on('input change', '.vertical-offset-section input[type="range"]', function() {
          $(this).closest('.form-fields').find('.vertical-offset-value-display').val($(this).val());
        });
        html.on('input change blur', '.vertical-offset-value-display', function(event) {
          const raw = String($(this).val()).trim();
          if (event.type === 'input' && (raw === '' || !Number.isFinite(Number(raw)))) return;
          const value = Math.round(normalizePortraitOffsetPercent(raw));
          $(this).closest('.form-fields').find('input[type="range"]').val(value);
          if (event.type !== 'input') $(this).val(value);
        });

        // Синхронизация слайдера высоты портрета с отображением значения (двунаправленная)
        const portraitHeightSlider = html.find('input[name="portraitHeightMultiplier"][type="range"]');
        const portraitHeightDisplay = html.find('input.multiplier-value-display');

        if (portraitHeightSlider.length && portraitHeightDisplay.length) {
          const min = parseFloat(portraitHeightSlider.attr('min')) || 0.1;
          const max = parseFloat(portraitHeightSlider.attr('max')) || 2;
          const step = parseFloat(portraitHeightSlider.attr('step')) || 0.1;

          const normalize = (v) => {
            const n = Number(v);
            if (!Number.isFinite(n)) return null;
            // clamp
            let clamped = Math.max(min, Math.min(max, n));
            // snap to step
            clamped = Math.round((clamped - min) / step) * step + min;
            // avoid float precision issues
            return Number(clamped.toFixed(10));
          };

          // range -> number
          portraitHeightSlider.on('input change', function() {
            const v = normalize($(this).val());
            if (v !== null) portraitHeightDisplay.val(v);
          });

          // number -> range (allow keyboard input)
          portraitHeightDisplay.on('input change blur', function() {
            const raw = $(this).val();
            const v = normalize(raw);
            if (v === null) return;
            portraitHeightSlider.val(v);
            // reflect normalized value back to the number input
            $(this).val(v);
          });
        }

        // Sync the per-portrait breathing multiplier slider with its numeric input.
        const breathingMultiplierSlider = html.find('input[name="portraitBreathingMultiplier"][type="range"]');
        const breathingMultiplierDisplay = html.find('input.breathing-multiplier-value-display');

        if (breathingMultiplierSlider.length && breathingMultiplierDisplay.length) {
          const min = parseFloat(breathingMultiplierSlider.attr('min')) || 0;
          const max = parseFloat(breathingMultiplierSlider.attr('max')) || 3;
          const step = parseFloat(breathingMultiplierSlider.attr('step')) || 0.05;

          const normalize = (v) => {
            const n = Number(v);
            if (!Number.isFinite(n)) return null;
            let clamped = Math.max(min, Math.min(max, n));
            clamped = Math.round((clamped - min) / step) * step + min;
            return Number(clamped.toFixed(10));
          };

          breathingMultiplierSlider.on('input change', function() {
            const v = normalize($(this).val());
            if (v !== null) breathingMultiplierDisplay.val(v);
          });

          breathingMultiplierDisplay.on('input change blur', function() {
            const raw = $(this).val();
            const v = normalize(raw);
            if (v === null) return;
            breathingMultiplierSlider.val(v);
            $(this).val(v);
          });
        }

        // Кнопка добавления эмоции — рендерит Handlebars-шаблон
        html.find('.emotion-add-btn').on('click', async (e) => {
          e.preventDefault();

          const emotionsList = html.find('.emotions-list');
          const newIndex     = emotionsList.find('.ginzzzu-emotion-item').length;

          const emotion = {
            emoji: "",
            name: "",
            displayName: "",
            imagePath: "",
            animation: "none",
            colorIntensity: "none",
            heightMultiplier: 1,
            verticalOffsetPercent: 0
          };

          const newEmotionHtml = await renderTemplate(PORTRAIT_EMOTION_TEMPLATE, {
            emotion,
            idx: newIndex,
            motions: motionOptions,
            colors: colorOptions
          });

          const $item = $(newEmotionHtml);
          emotionsList.append($item);
          bindRemoveHandlers($item);
          bindMoveHandlers($item);
          bindFilePickers($item);
          updateEmotionCount();
          selectEmotionItem($item);
          detailPanel.find('.emotion-name').trigger('focus');
        });
      }

    }, {
      width: dialogWidth,
      resizable: true
    });

    dialog.render(true);
  });
}

Hooks.once("init", async () => {
  await loadTemplates([
    `modules/${MODULE_ID}/templates/portrait-config-emotion-item.hbs`
  ]);
});
