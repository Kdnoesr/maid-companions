//! 90-dev-harness：本地调试 harness（LG27-HARNESS-BEGIN/END 包裹）。
//! 内容：window.__mcDev 调试桥、热重载与手工触发入口，仅供开发。
//! 依赖：前 12 块的导出；不放业务逻辑。
//! 发布：构建/交付前必须整段剥离（v09/scripts/check_artifact.mjs 会拒绝无 --allow-harness 的产物）。
				body.removeAttribute("data-dsh-maid-companion-chat-active");
					void body.offsetHeight;
					body.setAttribute("data-dsh-maid-companion-chat-active", "");
				} else {
					body.setAttribute("data-dsh-maid-companion-chat-active", "");
					void body.offsetHeight;
					body.removeAttribute("data-dsh-maid-companion-chat-active");
				}
			};
			// 立绘作为内容之下的常驻底层图层（像 PS 图层）：任何视图都显示，
			// 只是排在内容之后。舞台放入对话视图根内，根内内容设为 relative 盖在其上。
			const syncVisibility = () => {
				if (!enabledPref) return;
				if (!body.hasAttribute(OWNER_ATTR)) body.setAttribute(OWNER_ATTR, "");
				ensureStage(stage);
			};

			// 照搬 maid-atelier 皮肤的 syncComposerMotion：按 data-phase hero↔active 翻转，
			// 置 body[data-dsh-maid-companion-motion=dock|rise]（560ms 后清除），驱动输入卡
			// 的 dock/rise 动画（即皮肤在会话切换时的签名动效）。
			let motionPhase;
			let motionTimer;
			const syncComposerMotion = () => {
				const root = document.querySelector("[data-phase='hero'], [data-phase='active']");
				const next = root?.dataset?.phase;
				if (next !== "hero" && next !== "active") return;
				if (motionPhase !== undefined && motionPhase !== next) {
					body.setAttribute("data-dsh-maid-companion-motion", next === "active" ? "dock" : "rise");
					if (motionTimer) clearTimeout(motionTimer);
					motionTimer = setTimeout(() => body.removeAttribute("data-dsh-maid-companion-motion"), 560);
				}
				motionPhase = next;
			};

			// ── 2026-10-26 · 修「设置窗卡死 / 永久骨架屏」──────────────
			// 自激回路：本插件自己会往 DOM 里插 4 根玻璃条 + 磨砂垫层 + <svg>滤镜，
			// 这些 childList 变动会被下面这个 observer 收到 → liquid.refresh()
			// → 120ms 后 sync() → rebuildAll() → applyTo() → installRim()
			// → 又插一遍条子/垫层 → 又被收到 …… 无限循环。
			// 每一轮还要重算 4 张 canvas 位移贴图，主线程被彻底占满，
			// 于是设置面板的内容（插件列表/模型页）永远画不出来，只剩骨架屏。
			// 判据：一条 childList 记录里增删的节点**全部是插件自己插的**时，不触发重建。
			const SVG_NS_URI = "http://www.w3.org/2000/svg";
			const OWN_ATTRS = ["data-mc-glass-rim", "data-mc-glass-rim-bar", "data-mc-glass-bed", "data-mc-glass-soft", "data-mc-glass-veil", "data-mc-glass-svg", "data-mc-frost"];
			const isOwnNode = (n) => {
				for (let el = n && (n.nodeType === 1 ? n : n.parentElement); el; el = el.parentElement) {
					for (const a of OWN_ATTRS) if (el.hasAttribute(a)) return true;
				}
				return false;
			};
			const isOwnMutation = (record) => {
				if (isOwnNode(record.target)) return true;
				if (record.type !== "childList") return false;
				const { addedNodes, removedNodes } = record;
				return addedNodes.length + removedNodes.length > 0 &&
					Array.prototype.every.call(addedNodes, isOwnNode) &&
					Array.prototype.every.call(removedNodes, isOwnNode);
			};
			observer = new MutationObserver((batch) => {
				if (!enabledPref) return;
				// Text inside chat cannot replace the stage, change phase or add glass.
				const records = batch.filter(record => {
					if (record.type === "childList") {
						const { addedNodes, removedNodes } = record;
						if (addedNodes.length + removedNodes.length &&
							Array.prototype.every.call(addedNodes, node => node.nodeType === 3) &&
							Array.prototype.every.call(removedNodes, node => node.nodeType === 3) &&
							record.target.closest?.(CHAT_SELECTOR)) return false;
					}
					return !isOwnMutation(record);
				});
				if (!records.length) return;
				if (portraitStore.getSnapshot()) {
					setChatActive();
					syncVisibility();
				}
				if (!glassStore.getSnapshot()) return;
				syncComposerMotion();
				liquid.refresh(records);
			});
			observer.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-chat-flow", "data-message-bubble", "data-phase", "aria-selected", "data-menu-material", "aria-hidden", "role", "class", "data-composer-card", "aria-modal", "data-context-menu", "data-document-zoom-controls", "data-quote-popover"] });

			resizeHandler = () => {
				if (!enabledPref || !portraitStore.getSnapshot()) return;
				body.setAttribute("data-dsh-maid-companion-resizing", "");
				if (resizeTimer) clearTimeout(resizeTimer);
				resizeTimer = setTimeout(() => body.removeAttribute("data-dsh-maid-companion-resizing"), 120);
			};
			window.addEventListener("resize", resizeHandler);
			if (!hasAcceleratedWebGL()) body.setAttribute("data-dsh-maid-companion-low-power", "");

			const reducedTransparency = window.matchMedia?.("(prefers-reduced-transparency: reduce)");
			const syncFeatures = () => {
				const portraits = enabledPref && portraitStore.getSnapshot();
				const glass = enabledPref && glassStore.getSnapshot() && !reducedTransparency?.matches;
				if (portraits) {
					syncVisibility();
					setChatActive();
				} else {
					stage.remove();
					body.removeAttribute(OWNER_ATTR);
					body.removeAttribute("data-dsh-maid-companion-chat-active");
					body.removeAttribute("data-dsh-maid-companion-resizing");
					clearTimeout(resizeTimer);
					lastChatActive = false;
				}
				const wasGlass = body.hasAttribute(GLASS_ATTR);
				body.toggleAttribute(GLASS_ATTR, glass);
				if (glass && !wasGlass) {
					syncComposerMotion();
					liquid.install();
				} else if (!glass && wasGlass) {
					liquid.uninstall();
					clearTimeout(motionTimer);
					motionTimer = undefined;
					motionPhase = undefined;
					body.removeAttribute("data-dsh-maid-companion-motion");
				}
			};
			const featureSubscriptions = [enabledStore, portraitStore, glassStore].map(store => store.subscribe(syncFeatures));
			reducedTransparency?.addEventListener?.("change", syncFeatures);
			syncFeatures();

			// ── 通用设置开关（React，样式与其它开关一致）──────────────────
			try {
				ctx.slots.inject("settings.general.item", () =>
					ctx.slots.register({ name: "settings.general.item", id: "maid-companions-enabled", order: 25 },
						MaidCompanionsSetting,
					));
			} catch (error) {
				console.error("[maid-companions] settings inject failed", error);
			}

			ctx.effect(() => () => {
				observer?.disconnect();
				if (resizeHandler) window.removeEventListener("resize", resizeHandler);
				if (resizeTimer) clearTimeout(resizeTimer);
				if (motionTimer) clearTimeout(motionTimer);
				reducedTransparency?.removeEventListener?.("change", syncFeatures);
				for (const unsubscribe of featureSubscriptions) unsubscribe();
				body.removeAttribute(GLASS_ATTR);
				stage.remove();
				body.removeAttribute(OWNER_ATTR);
				body.removeAttribute("data-dsh-maid-companion-chat-active");
				body.removeAttribute("data-dsh-maid-companion-resizing");
				body.removeAttribute("data-dsh-maid-companion-low-power");
				body.removeAttribute("data-dsh-maid-companion-motion");
			}, "maid-companions: teardown");
		}

		exports.apply = apply;
		exports.inject = ["slots"];
		return module.exports;
	}
});
