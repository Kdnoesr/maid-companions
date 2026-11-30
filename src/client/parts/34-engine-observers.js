//! Visibility and resize observers, reconciliation, and engine lifecycle.
//! Continues the createLiquidGlass closure from part 33.
//! Part 40 finishes teardown and exports the client plugin.
			// Implicit-root IO accounts for clipping by the actual scroll ancestors.
			let bubbleObserver = null;
			const observedBubbles = new Set();
			const liveBubbles = new Set();
			const bubbleSelector = CHAT_SELECTOR + " [data-message-bubble]:not([data-composer-card], [data-menu-material], [role])";
			const observeBubble = (el) => {
				if (observedBubbles.has(el)) return;
				observedBubbles.add(el);
				bubbleObserver.observe(el);
			};
			// 移除已断开或已不再符合气泡选择器的观察目标（长对话里随 React 回收节点发生）。
			const pruneBubbles = () => {
				for (const el of observedBubbles) {
					if (el.isConnected && el.matches(bubbleSelector)) continue;
					bubbleObserver.unobserve(el);
					observedBubbles.delete(el);
					if (liveBubbles.delete(el)) unmount(el);
				}
			};
			/**
			 * 对账消息气泡观察目标。
			 * · 无参：全量扫描聊天区（安装、主题切换、非聊天区结构变化时用）；
			 * · 传 roots：只扫描这批"新增节点子树"，其余只做断开清理。
			 *   长对话里流式输出会持续插入元素节点，全量 querySelectorAll
			 *   （尤其是带 :has() 的 LIQUID_SELECTOR）在 3.7 万元素时约 16ms/次，
			 *   是滚动与打字卡顿的主因；增量路径把每次成本压到与新增节点数成正比。
			 */
			const discoverBubbles = (roots) => {
				if (!bubbleObserver) return;
				if (Array.isArray(roots)) {
					for (const root of roots) {
						if (!root || root.nodeType !== 1) continue;
						try {
							if (root.matches(bubbleSelector)) observeBubble(root);
							const inner = root.querySelectorAll(bubbleSelector);
							for (const el of inner) observeBubble(el);
						} catch { /* 忽略跨文档/已断开节点 */ }
					}
					pruneBubbles();
					return;
				}
				const wanted = new Set(document.querySelectorAll(bubbleSelector));
				for (const el of observedBubbles) if (!wanted.has(el)) {
					bubbleObserver.unobserve(el);
					observedBubbles.delete(el);
					if (liveBubbles.delete(el)) unmount(el);
				}
				for (const el of wanted) observeBubble(el);
			};
			const onBubbleIntersection = (entries, observer) => {
				if (observer !== bubbleObserver) return;
				for (const {target, isIntersecting, intersectionRect} of entries) {
					if (!observedBubbles.has(target)) continue;
					const eligible = target.isConnected && target.matches(bubbleSelector);
					if (!eligible) {
						observer.unobserve(target);
						observedBubbles.delete(target);
					}
					if (!eligible || !isIntersecting || intersectionRect.width <= 0 || intersectionRect.height <= 0) {
						if (liveBubbles.delete(target)) unmount(target);
					} else if (!instances.has(target)) {
						liveBubbles.add(target);
						applyTo(target, mount(target));
					}
				}
			};
			let resizeTimer = null;
			const dirtySizes = new Set();
			const onResize = (entries, observer) => {
				if (observer !== ro) return;
				for (const {target} of entries) if (instances.has(target)) dirtySizes.add(target);
				if (resizeTimer !== null || !dirtySizes.size) return;
				resizeTimer = setTimeout(() => {
					resizeTimer = null;
					for (const el of dirtySizes) {
						const inst = instances.get(el);
						if (inst && el.isConnected) applyTo(el, inst);
					}
					dirtySizes.clear();
				}, 120);
			};
			const rebuildAll = () => { for (const [el, inst] of instances) applyTo(el, inst); };
			const mountNew = () => {
				try {
					const wanted = collectTargets();
					discoverBubbles();
					const wantedSet = new Set([...wanted, ...liveBubbles]);
					for (const el of instances.keys()) if (!wantedSet.has(el)) unmount(el);
					for (const el of wanted) {
						if (!instances.has(el)) applyTo(el, mount(el));
					}
					// 已失效目标同步卸载，避免宿主复用节点时留下滤镜。
				} catch { /* 忽略 */ }
			};

			// ── 聊天区结构变化的增量快路径 ────────────────────────────────
			// 流式输出会不停往聊天区插段落/代码块/表格节点；这些节点都不是玻璃目标
			// （气泡由 IntersectionObserver 接管，输入框与浮层都在聊天区之外）。
			// 而 collectTargets() 的 LIQUID_SELECTOR 带 :has()，实测 7k 元素 2.3ms、
			// 37k 元素 16ms —— 每次结构变化都全量扫一遍正是长对话卡顿的主因。
			// 这里先做一次极廉价的分类：确认只涉及聊天区、且新增子树里没有候选面，
			// 就只对账气泡（成本与新增节点数成正比），不做全量扫描。
			const insideChat = (records) => {
				if (!Array.isArray(records) || records.length === 0) return false;
				for (const r of records) {
					if (r.type !== "childList" && r.type !== "attributes") return false;
					if (!r.target || !r.target.closest || !r.target.closest(CHAT_SELECTOR)) return false;
				}
				return true;
			};
			const chatCouldAddGlass = (records) => {
				for (const r of records) {
					const nodes = r.type === "childList" ? r.addedNodes : (r.target ? [r.target] : []);
					for (const node of nodes) {
						if (!node || node.nodeType !== 1) continue;
						try {
							if (node.matches(LIQUID_SELECTOR) || node.querySelector(LIQUID_SELECTOR)) return true;
							// 新插入的子节点可能让已存在的祖先（:has() 系选择器）变成玻璃目标。
							let p = node.parentElement;
							for (let i = 0; p && i < 4; i++, p = p.parentElement) {
								if (p.matches(LIQUID_SELECTOR)) return true;
							}
						} catch { return true; }
					}
				}
				return false;
			};
			const pruneDeadInstances = () => {
				for (const el of instances.keys()) if (!el.isConnected) unmount(el);
			};

			// 去抖调度：默认重建全部贴图；也可传入别的任务（如 sync）。
			// 单一定时器 = 同一时间窗内多次触发只跑最后一次，避免 DOM 频繁变动时反复重算。
			const schedule = (task, delay) => {
				if (timer !== null) clearTimeout(timer);
				timer = setTimeout(task ?? rebuildAll, delay ?? 120);
			};

			/** 让实例集合与当前 DOM 对齐：新增的挂上，消失的卸掉。 */
			const sync = () => {
				try {
					const wanted = collectTargets();
					for (const el of wanted) if (!instances.has(el)) mount(el);
					for (const el of Array.from(instances.keys())) if (wanted.indexOf(el) < 0 && !liveBubbles.has(el)) unmount(el);
					rebuildAll();
				} catch { /* 忽略 */ }
			};

			/** React 重建节点 / 浮层开合时由外部 MutationObserver 调用。
			 *  收到 records 时先判断能否走聊天区增量快路径；否则全量对账。
			 *  ⚠️ 时序要求（用户反馈"打开设置窗会闪一下才变液态玻璃"）：
			 *  浮层刚插入 DOM 时，**必须尽快**挂上滤镜，否则会先以
			 *  CSS 回退外观（较实的毛玻璃）显示一两帧，再突变成液态玻璃。
			 *  所以这里分两步：
			 *    · 立刻（同步）只为"新出现的目标"建滤镜 —— 通常只有 1 个浮层，
			 *      且贴图已降采样到 ≤512，单次只要 1~3ms，不会造成掉帧；
			 *    · 失效目标立即卸载；尺寸与主题变化由各自的观察器调度。 */
			const refresh = (records) => {
				try {
					if (ro === null) return;
					if (insideChat(records) && !chatCouldAddGlass(records)) {
						const added = [];
						for (const r of records) {
							if (r.type !== "childList") continue;
							for (const n of r.addedNodes) if (n.nodeType === 1) added.push(n);
						}
						discoverBubbles(added);
						pruneDeadInstances();
						return;
					}
					mountNew();
				} catch { /* 忽略 */ }
			};

			return {
				/** @returns {boolean} 是否真的启用了折射 */
				install() {
					try {
						if (installed) return true;
						if (!(typeof CSS !== "undefined" && CSS.supports && CSS.supports("backdrop-filter", "url(#x)"))) return false;
						if (document.body.hasAttribute("data-dsh-maid-companion-low-power") || !hasAcceleratedWebGL()) return false;
						ro = new ResizeObserver(onResize);
						// v0.4.6：主题切换（深浅）会让底色/内辉语义整体反转，
						// 而色彩是内联写死的 → 必须重算一遍。宿主切主题只改 body 属性，
						// 不会触发布局变化，ResizeObserver 收不到，故单独盯这个属性。
						try {
							themeObs = new MutationObserver(() => schedule(sync, 80));
							themeObs.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme", "data-ds-theme-source"] });
						} catch { themeObs = null; }
						if (typeof IntersectionObserver === "function") bubbleObserver = new IntersectionObserver(onBubbleIntersection, { threshold: [0, 0.00001] });
						discoverBubbles();
						sync();
						installed = true;
						return true;
					} catch { return false; }
				},
				/** React 重建节点 / 浮层开合时由外部 MutationObserver 调用。
				 *  ⚠️ 时序要求（用户反馈"打开设置窗会闪一下才变液态玻璃"）：
				 *  浮层刚插入 DOM 时，**必须尽快**挂上滤镜，否则会先以
				 *  CSS 回退外观（较实的毛玻璃）显示一两帧，再突变成液态玻璃。
				 *  所以这里分两步：
				 *    · 立刻（同步）只为"新出现的目标"建滤镜 —— 通常只有 1 个浮层，
				 *      且贴图已降采样到 ≤512，单次只要 1~3ms，不会造成掉帧；
				 *    · 失效目标立即卸载；尺寸与主题变化由各自的观察器调度。 */
				refresh,
				/** 开发期诊断：为什么某个元素没被接管（只读，不影响生产逻辑）。 */
				debug() {
					try {
						const wanted = collectTargets();
						const d = (el) => ({
							tag: el.tagName,
							cls: (typeof el.className === "string" ? el.className : "").slice(0, 40),
							role: el.getAttribute("role"),
							dm: el.getAttribute("data-menu-material"),
							trig: el.hasAttribute("data-trigger-menu"),
							kind: surfaceKind(el),
							area: el.offsetWidth * el.offsetHeight,
							mounted: instances.has(el),
						});
						return {
							ver: MC_VER,
							found: Array.prototype.slice.call(document.querySelectorAll(LIQUID_SELECTOR)).map(d),
							wanted: wanted.map(d),
							mounted: Array.from(instances.keys()).map(d),
						};
					} catch (e) { return { error: String(e && e.message || e) }; }
				},
