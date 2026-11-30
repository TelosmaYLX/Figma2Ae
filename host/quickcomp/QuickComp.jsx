#target aftereffects
// QuickComp —— After Effects 面板脚本
// 主面板：创建合成 / 解除合成 / 复制合成 / 修改合成 / 匹配时长 / 逐帧烘焙 / 快速放大 / 裁剪合成（单帧 · 全片 · 蒙版）
// 设置全部在「选项」窗口里；裁剪的测量与执行都走配套插件 QuickComp.aex。

function BPC_Main (thisObj) {

    // 全局变量
    var tcd_origParentFolder, tcd_parentFolder, tcd_fixExp, tcd_maxDepth, tcd_copyNum, tcd_progDlg;
    var tcd_scriptName = "QuickComp";
    var tcd_version = "1.0.23";
    var tcd_folderNameDef = "Duplicated Comps";
    var previousComps = [];
    var previousFolders = [];
    var previousFootage = [];
    var tcd_prefsToSave = [];
    var tcd_expFixCount = 0;


    // ==================== 界面语言（i18n）====================
    // 设计前提：**中文是规范值**。逻辑比较、偏好里存的下拉值、默认值、迁移判断一律用中文，
    // 英文只改「显示出来的那一份文案」。因此：
    //   · 中文界面下 qcT() 原样返回入参 —— 中文路径的文案与行为与加 i18n 之前逐字节一致；
    //   · 下拉项的规范值挂在 item.qcKey 上，读写都走 qc_drpKey()/qc_capturePrefs，
    //     落进 app.settings 的仍是中文 → 老偏好、来回切语言都照旧能匹配上；
    //   · 切语言只把控件树上的文案重刷一遍（qc_langize），不重建窗口、不动任何状态。
    // 表里没收录的文案原样显示：漏翻只会漏一句，不会崩、也不会改行为。
    // 英文用 After Effects 自己的术语（Pre-compose / out point / mask / track matte / CTI …）。
    var QC_I18N = {
        // ---------------- 主面板 ----------------
        "裁剪合成": "Crop Comp",
        "单帧": "Single Frame",
        "按当前帧裁剪。Ctrl 点击同时裁剪所有子合成": "Crop to the current frame. Ctrl-click to include all nested comps.",
        "全片": "Full Range",
        "按全片内容裁剪。Ctrl 点击同时裁剪所有子合成": "Crop to the full duration. Ctrl-click to include all nested comps.",
        "递归裁剪 · {0}": "Recursive Crop · {0}",
        "请选择要裁剪的合成": "Select a comp to crop.",
        "已处理 {0}/{1} 个合成，{2} 个尺寸有变化": "Processed {0}/{1} comps. {2} resized.",
        "工程已切换，裁剪已停止": "Project changed. Cropping stopped.",
        "合成已移除": "Comp removed",
        "蒙版": "Mask",
        "按选中图层的某个遮罩范围裁；一次 1 个图层": "Crops to the bounds of one mask on the selected layer. One layer at a time.",
        "创建合成": "Pre-compose",
        "为选中图层创建预合成，按住Ctrl合并创建合成、按住Shift创建后单帧裁剪、按住Alt创建后全片裁剪": "Pre-composes the selected layers. Ctrl = merge into one comp; Shift = crop to the layer bounds (single frame); Alt = full-range crop.",
        "为选中图层创建预合成，按住Ctrl逐个创建合成、按住Shift创建后单帧裁剪、按住Alt创建后全片裁剪": "Pre-composes the selected layers. Ctrl = pre-compose each layer separately; Shift = crop to the layer bounds (single frame); Alt = full-range crop.",
        "解除合成": "Un-precompose",
        "把选中的预合成图层拆回当前合成；一次 1 个图层": "Moves a precomp layer's contents back into the current comp. One layer at a time.",
        "复制合成": "Duplicate Comp",
        "完整复制合成层级（含子合成）；按住 Ctrl 打开复制选项；目标取时间轴选中图层，其次项目面板选中项": "Duplicates a whole comp hierarchy including nested comps. Ctrl+click opens the Duplicate options; target: the layer selected in the Timeline, else the comps selected in the Project panel.",
        "修改合成": "Modify Comp",
        "批量修改选中合成的时长 / 帧率 / 尺寸": "Batch-changes duration, frame rate and size of the selected comps.",
        "匹配时长": "Match Duration",
        "将选中图层的时长匹配到当前时间头；勾选「包含嵌套图层」时才连子合成；按住 Ctrl 则匹配到合成末端": "Match CTI Duration for the selected layers; nested subcomps are included only when “Include Nested Layers” is on; hold Ctrl to match to the end of the current comp.",
        "逐帧烘焙": "Bake Keyframes",
        "以选中关键帧首尾为范围，逐帧烘焙这些属性；带表达式的属性会采样结果并关闭表达式": "Bakes every frame of the properties whose keyframes are selected, from the first to the last selected keyframe. Expression properties are sampled and their expressions turned off.",
        "选项": "Options",
        "裁剪合成、创建合成、解除合成、复制合成、匹配时长的全部选项": "All settings for Crop Comp, Pre-compose, Un-precompose, Duplicate Comp and Match Duration.",

        // ---------------- 选项 · 裁剪合成 ----------------
        "边距": "Padding",
        "裁剪后内容四周保留的空白像素数": "Blank pixels kept around the content after cropping.",
        "边距像素数，0-2000": "Padding in pixels, 0-2000",
        "扩展": "Expand",
        "先把画幅外 N 像素内的内容也纳入范围；画幅外没内容时与不勾选一样": "Also takes content within N pixels outside the comp frame into account; same as off when there is no such content.",
        "扩展像素数，0-2000": "Expansion in pixels, 0-2000",
        "快速放大": "Quick Enlarge",
        "按时间轴选中的合成图层放大（没有选中时按当前合成）；像素数在「选项 · 裁剪合成」里设，默认 100": "Enlarges the comp layer selected in the Timeline (otherwise the current comp) by the set padding on all four sides; set the padding in Options · Crop Comp, default 100.",
        "把画幅四周各向外扩展「快速放大」按钮每次使用的像素数": "The padding the Quick Enlarge button expands the frame by on each side.",
        "快速放大像素数，0-2000": "Quick-enlarge padding in pixels, 0-2000",
        "像素": "px",
        "包含遮罩": "Include Masks",
        "算内容边界时是否计入遮罩": "Whether masks count when computing the content bounds.",
        "裁完删除遮罩": "Delete Mask After Crop",
        "蒙版裁剪完成后删除所用遮罩": "Deletes the mask used by the crop once it is done.",
        "扫描精度": "Scan Quality",
        "全片裁切用的扫描分辨率": "Scan resolution used by Full Range.",
        "扫描用的分辨率：1 最精确也最慢，1/8 最快。内容不会被裁掉，只是边界可能多留一点": "Scan resolution: 1 is the most precise and slowest, 1/8 the fastest. Content is never cropped away; the bounds may just keep a little extra.",
        "同步嵌套引用": "Sync Nested References",
        "被裁合成被别的合成引用时，同步引用图层的锚点与遮罩，让父合成画面不位移": "When the cropped comp is used elsewhere, the referencing layers' anchor points and masks are updated too, so the parent comp does not shift.",
        "锚点居中": "Center Anchor",
        "裁剪完成后，把引用被裁合成的那个合成图层的锚点居中（画面不动）；右边选口径": "After cropping, centers the anchor point of the layer that references the cropped comp (nothing shifts on screen); the menu on the right picks the reference point.",
        "图层内容中心 = 它引用的那个合成的新尺寸中心；合成中心 = 父合成画幅中心": "Layer Content Center = center of the cropped comp's new size; Comp Center = center of the parent comp's frame.",

        // ---------------- 选项 · 创建合成 ----------------
        "名称": "Name",
        "跟随图层名": "Use Layer Name",
        "用原图层名命名预合成；重名时自动加 _1、_2…": "Names the precomp after the source layer; duplicates get _1, _2…",
        "方式": "Mode",
        "逐个": "Separate",
        "每个选中图层单独生成一个预合成": "Creates a separate precomp for each selected layer.",
        "合并": "Merge",
        "所有选中图层合并进一个预合成": "Merges all selected layers into one precomp.",
        "时长匹配图层": "Match Layer Duration",
        "预合成时长＝所选图层跨度，并保持原时间位置": "The precomp duration equals the span of the selected layers, keeping their original positions.",
        "已按图层边界裁剪（单帧）：": "Cropped to the layer bounds (single frame):",
        "已按图层边界裁剪（全片）：": "Cropped to the layer bounds (full range):",
        "自动单帧裁剪未能执行：": "The automatic single-frame crop did not run: ",
        "自动全片裁剪未能执行：": "The automatic full-range crop did not run: ",
        "未找到可裁剪的目标合成": "no target comp to crop was found",
        "目标时长＝当前合成时长（按住 Ctrl 点「匹配时长」）": "Target duration = current comp duration (Ctrl+click on Match Duration)",
        "官方预合成完成：新合成「{0}」，搬入 {1} 个图层": "Official Pre-compose done: new comp \"{0}\", {1} layer(s) moved in",
        "官方预合成未能完成（": "The official Pre-compose could not run (",
        "）：已改用脚本自己的合并": "): the script's own merge was used instead",
        "这个 AE 版本没有官方预合成接口（LayerCollection.precompose）": "this After Effects version has no official pre-compose API (LayerCollection.precompose)",
        "读不到要搬走的图层序号": "the layer indices to move could not be read",
        "官方预合成没有返回新合成": "the official Pre-compose returned no new composition",
        "官方预合成之后找不到新生成的那个预合成图层": "the new precomp layer could not be found after the official Pre-compose",

        // ---------------- 选项 · 解除合成 ----------------
        "变换": "Transform",
        "预合成图层自身的变换如何处理": "How the precomp layer's own transform is handled.",
        "烘焙到图层＝合并进每个提取图层；控制空层＝新建空层承载；丢弃＝不保留": "Bake into Layer = merged into each extracted layer; Null Object = a new null carries it; Discard = not kept.",
        "效果/遮罩": "Effects / Masks",
        "复制到子图层＝效果与遮罩逐个复制到每个提取图层；丢弃＝不保留": "Copy to Sublayers = effects and masks are copied onto each extracted layer; Discard = not kept.",
        "命名": "Naming",
        "加预合成名": "Prepend Precomp Name",
        "提取出的图层名前加「预合成图层名_」": "Prepends “<precomp layer name>_” to each extracted layer name.",
        "前缀": "Prefix",
        "提取出的图层名再加自定义前缀": "Adds a custom prefix to the extracted layer names.",
        "图层名前缀": "Layer name prefix",
        "保留预合成图层": "Keep Precomp Layer",
        "提取后不删除原预合成图层，画面叠加便于对比": "Keeps the original precomp layer so you can compare the result side by side.",
        "删除源合成": "Delete Source Comp",
        "解除后删除不再被任何合成与渲染队列引用的源合成": "After un-precomposing, deletes the source comp if no other comp or Render Queue item uses it.",

        // ---------------- 选项 · 复制合成 ----------------
        "递增": "Increment",
        "自动递增名称中的数字；名称里没有数字时自动加序号": "Increments the number in the name; if there is none, a sequence number is appended.",
        "递增首个或末尾数字": "Increments the first or the last number.",
        "颜色": "Label Color",
        "给复制项设标签颜色，默认自动循环换色": "Sets a label color on the duplicated items; the default cycles through colors.",
        "自动循环＝每份副本自动换色；也可固定选一个颜色": "Auto Cycle = every copy gets the next color; or pick one fixed color.",
        "文件夹": "Folder",
        "把复制项归入指定名称的新文件夹": "Puts the duplicated items into a new folder with the given name.",
        "份数": "Copies",
        "复制几份（只作用于「复制合成」，不影响「创建合成」）": "How many copies to make (applies to Duplicate Comp only, not to Pre-compose).",
        "复制几份，不小于 1 的整数（只作用于「复制合成」）": "Number of copies, an integer ≥ 1 (Duplicate Comp only).",
        "选中副本": "Select Copies",
        "复制完成后选中新的顶级副本": "Selects the new top-level copies when the duplication is done.",
        "高级选项": "Advanced",
        "展开加 / 替换 / 排除 / 深度 / 表达式 / 素材 / 纯色（不常用，默认收起）": "Prefix/Suffix, Replace, Exclude, Depth, Expressions, Footage, Solids (rarely used; collapsed by default).",
        "加": "Prefix/Suffix",
        "给复制项名称加前缀或后缀": "Adds a prefix or a suffix to duplicated item names.",
        "替换": "Replace",
        "在名称中查找并替换，不区分大小写": "Finds and replaces text in names, case-insensitively.",
        "查找": "Find",
        "替换为": "Replace with",
        "排除": "Exclude",
        "排除名称含指定前缀/后缀/正则的项": "Excludes items whose names match the given prefix, suffix or regular expression.",
        "深度": "Depth",
        "复制过程最多深入多少层": "How many levels deep the duplication goes.",
        "表达式": "Expressions",
        "因复制导致的合成名变化会同步更新表达式引用": "Updates expression references when comp names change because of the duplication.",
        "素材": "Footage",
        "复制素材引用，不复制硬盘文件": "Duplicates footage references, not the files on disk.",
        "纯色": "Solids",
        "复制合成中用到的纯色": "Duplicates the solids used in the comp.",
        "复制": "Duplicate",
        "按当前设置执行复制（等同主面板的「复制合成」）": "Runs one duplication with the current settings (same as the Duplicate Comp button).",

        // ---------------- 选项 · 匹配时长 ----------------
        "来源": "Source",
        "目标时长取自哪里；「当前时间」＝指示器位置 + 1 帧": "Where the target duration comes from. “Current Time” = the CTI plus one frame.",
        "自定义": "Custom",
        "时:分:秒:帧；来源选「自定义」时用它": "hours:minutes:seconds:frames; used when Source is Custom.",
        "包含嵌套图层": "Include Nested Layers",
        "勾选后连子合成里的图层一起改（含其时长）；不勾只改当前这个合成": "When on, the layers inside nested subcomps are changed too (and their durations). When off, only the current comp is touched.",
        "包含锁定图层": "Include Locked Layers",
        "锁定图层默认跳过": "Locked layers are skipped by default.",
        "嵌套缩放": "Nested Scaling",
        "把嵌套预合成图层缩放成适合当前合成": "Scales nested precomp layers to fit the current comp.",

        // ---------------- 匹配时长的结果报告 ----------------
        "完成：匹配 {0} 个图层，目标时长 {1}": "Done: matched {0} layer(s), target duration {1}",
        "：图层锁定且无法解锁，未匹配": ": layer is locked and could not be unlocked, not matched",

        // ---------------- 逐帧烘焙：结果与报告 ----------------
        "QuickComp - 逐帧烘焙": "QuickComp - Bake Keyframes",
        "请先在时间轴里选中要烘焙的关键帧": "Select the keyframes to bake in the Timeline first.",
        "选中关键帧的属性都不支持逐帧烘焙": "None of the properties with selected keyframes can be baked.",
        "读不到合成帧率，无法逐帧烘焙": "Cannot read the comp frame rate; nothing to bake.",
        "选中的关键帧不足两帧，请至少选中不同两帧上的关键帧": "The selected keyframes span less than two frames; select keyframes on at least two different frames.",
        "属性没有值": "The property has no value",
        "（表达式已关闭 · 整段合成）": " (expression disabled, whole comp)",
        "第 {0} 帧取值失败：{1}": "Failed to read a value at frame {0}: {1}",
        "第 {0} 帧取到非有限数值": "A non-finite value was read at frame {0}",
        "「{0}」{1}：值类型不支持逐帧烘焙": "\"{0}\" {1}: this value type cannot be baked",
        "「{0}」{1}：{2} 帧超过上限 {3}": "\"{0}\" {1}: {2} frames exceed the limit of {3}",
        "「{0}」{1}：读不到合成帧率或时长": "\"{0}\" {1}: cannot read the comp frame rate or duration",
        "「{0}」{1}：图层锁定且无法解锁": "\"{0}\" {1}: the layer is locked and cannot be unlocked",
        "「{0}」{1}：{2} 个关键帧{3}": "\"{0}\" {1}: {2} keyframes{3}",
        "「{0}」{1}：{2}": "\"{0}\" {1}: {2}",
        "逐帧烘焙（v{0}）：烘焙 {1} 个属性，共 {2} 个关键帧": "Bake Keyframes (v{0}): baked {1} propert(ies), {2} keyframes in total",
        "合成「{0}」· 范围 {1} – {2}（{3} 帧）": "Comp \"{0}\" · range {1} – {2} ({3} frames)",
        "合成「{0}」": "Comp \"{0}\"",
        "… 另有 {0} 个属性已写入": "… and {0} more propert(ies) baked",
        "带表达式的 {0} 个属性按整段合成烘焙：关掉表达式后范围外画面才不会变": "{0} expression propert(ies) are baked over the whole comp, so frames outside the selected range stay unchanged once the expressions are off",
        "跳过 {0} 个属性：": "Skipped {0} propert(ies):",
        "… 另有 {0} 个": "… and {0} more",
        "失败 {0} 个：": "Failed {0} propert(ies):",
        "{0}（v{1}）：{2} 个属性未能烘焙": "{0} (v{1}): {2} propert(ies) could not be baked",
        // 选项窗口 · 逐帧烘焙
        "按属性范围": "Per-Property Range",
        "勾选：每个属性按自己全部关键帧的首尾烘焙；不勾：统一按全部选中关键帧的首尾": "When on, each property is baked across its own first-to-last keyframes; when off, every property uses the whole selection range.",
        "清理重复": "Remove Duplicates",
        "连续相同值的多余关键帧只留必要端点：开头留最后一个、中间留首尾、结尾留第一个": "Consecutive identical values keep only the keyframes needed to hold them: the last one at the start, both ends in the middle, the first one at the end.",
        "合成「{0}」· 范围：每个属性按自己全部关键帧的首尾": "Comp \"{0}\" · range: each property's first-to-last keyframes",
        "「{0}」{1}：关键帧不足两帧，跳过": "\"{0}\" {1}: fewer than two keyframes, skipped",
        "，清理 {0} 个重复": ", {0} duplicate(s) removed",
        "清理重复关键帧：共删除 {0} 个": "Duplicate keyframes removed: {0}",

        // ---------------- 选项 · 通用 ----------------
        "重置": "Reset",
        "把本窗口里的全部设置还原成默认值（点击后会先弹窗确认）": "Restores every setting in this window to its default (asks for confirmation first).",
        "关闭": "Close",
        "切换界面语言（中文 / English）": "Switches the interface language (English / 中文)",

        // ---------------- 修改合成窗口 ----------------
        "时长": "Duration",
        "时:分:秒:帧，按各合成帧率换算": "hours:minutes:seconds:frames, converted with each comp's frame rate.",
        "常用时长": "Common durations",
        "应用": "Apply",
        "应用到项目面板选中的合成": "Applies to the comps selected in the Project panel.",
        "全部应用": "Apply All",
        "按当前设置依次应用时长、帧率、尺寸；三步合成一个撤销组": "Applies Duration, Frame Rate and Size with the current settings; all three steps share a single undo group.",
        "修改合成（全部应用）": "Modify Comp (Apply All)",
        "全部图层": "All Layers",
        "修改所有图层出点，并穿透到子合成": "Changes the out point of every layer and recurses into nested comps.",
        "仅到出点": "At Comp End",
        "仅修改出点≥合成出点的图层，并穿透到子合成": "Only changes layers whose out point reaches the comp's end, recursing into nested comps.",
        "仅合成": "Comp Only",
        "只改合成时长，不动任何图层": "Changes the comp duration only; no layer is touched.",
        "帧率": "Frame Rate",
        "1-99，可填小数": "1-99, decimals allowed.",
        "常用帧率": "Common frame rates",
        "穿透": "Recurse",
        "同时应用到嵌套子合成": "Applies to nested comps as well.",
        "尺寸": "Size",
        "宽度，1-30000": "Width, 1-30000",
        "高度，1-30000": "Height, 1-30000",
        "常用尺寸": "Common sizes",
        "锚点": "Anchor",
        "内容相对该点保持不动，等同 AE 合成设置里的锚点": "Content stays put relative to this point; the same anchor point as in Composition Settings.",

        // ---------------- 下拉项 / 对话框里的文案（代码里逐项加） ----------------
        "后缀": "Suffix",
        "正则匹配": "Regex",
        "首个": "First",
        "末尾": "Last",
        "烘焙到图层": "Bake into Layer",
        "控制空层": "Null Object",
        "丢弃": "Discard",
        "复制到子图层": "Copy to Sublayers",
        "自动循环": "Auto Cycle",
        "当前时间": "Current Time",
        "合成时长": "Comp Duration",
        "适合合成": "Fit to Comp",
        "适合宽度": "Fit to Width",
        "适合高度": "Fit to Height",
        "1（全分辨率，默认）": "1 (Full Resolution, default)",
        "1/8（最快）": "1/8 (Fastest)",
        "图层内容中心": "Layer Content Center",
        "合成中心": "Comp Center",
        "左上": "Top Left",
        "中上": "Top Center",
        "右上": "Top Right",
        "左中": "Middle Left",
        "居中": "Center",
        "右中": "Middle Right",
        "左下": "Bottom Left",
        "中下": "Bottom Center",
        "右下": "Bottom Right",
        "1 秒": "1 s",
        "2 秒": "2 s",
        "3 秒": "3 s",
        "4 秒": "4 s",
        "5 秒": "5 s",
        "10 秒": "10 s",
        "确定": "OK",
        "取消": "Cancel",
        "进度": "Progress",
        "表达式错误": "Expression Errors",
        "选择遮罩": "Select Mask",
        "资源串自检": "Resource check",

        // ---------------- 标签颜色的兜底名（读不到 AE 偏好时才用；见 tcd_getColorNames） ----------------
        "红色": "Red",
        "黄色": "Yellow",
        "浅绿色": "Light Green",
        "粉色": "Pink",
        "淡紫色": "Lavender",
        "桃红色": "Peach",
        "海泡沫": "Seafoam",
        "蓝色": "Blue",
        "绿色": "Green",
        "紫色": "Purple",
        "橙色": "Orange",
        "棕色": "Brown",
        "紫红色": "Magenta",
        "青色": "Cyan",
        "砂岩": "Sandstone",
        "深绿色": "Dark Green",

        // ---------------- 带占位符的模板（qcTf：拼接句子的英文语序与中文不同） ----------------
        "未填写{0}内容": "No {0} text entered",
        "未填写排除内容：{0}": "No exclusion text entered: {0}",
        "；扫描精度 1/{0}（扫 {1} 帧 → 边界候选 {2} 帧按全分辨率复测 {3} 帧）":
            "; scan quality 1/{0} (scanned {1} frames → {2} boundary candidates re-measured at full resolution across {3} frames)",
        // 裁剪的失败弹窗：只说「哪个失败 + 为什么」（完整报告在 %TEMP%\QuickComp_报告.txt）
        "{0}（v{1}）：{2} 个合成未能完成": "{0} (v{1}): {2} comp(s) could not be cropped",
        "\n… 另有 {0} 个": "\n… and {0} more",

        // ---------------- 标点/连接片段 ----------------
        // 这些是拼在句子里的「胶水」，英文标点与中文标点的间距规则不同（中文不留空格、英文要留），
        // 所以译文里的前后空格是**刻意**的：`值 + "（" + 内容 + "）"` -> `value + " (" + content + ")"`。
        "（": " (",
        "）": ")",
        "：": ": ",
        "；": "; ",
        "；…": "; …",
        "，": ", ",
        "、": ", ",
        "。": ".",
        "）。": ").",
        "），": "), ",
        "）；": "); ",
        "」）": "\")",
        "」：": "\": ",
        "」…": "\"…",
        "「": "\"",
        "」": "\"",
        // 注意：` …` / `\n…` / `—` 这三个在中英里**本来就一样**（省略号前的空格、破折号），
        // 所以不进表 —— 不翻译就是原样，进表反而会让「这段文案认识吗」的判断变歧义。
        " —— ": " — ",
        "｜": " | ",
        "（err=": " (err=",
        " fps）。": " fps).",

        // ---------------- 运行时提示与报告（第二阶段：拼接式句子，逐条译过） ----------------
        "选项窗口资源串解析失败：": "Failed to parse options window resource string: ",
        "\n\n请检查 QuickComp.jsx 中 optRes 的写法：资源串里不能有裸换行": "\n\nCheck how optRes is written in QuickComp.jsx: resource strings cannot contain bare line breaks",
        "（要换行请写 \\\\n 或用「；」分隔）。": " (to insert a line break write \\\\\n, or use \";\" as a separator).",
        "错误：深度限制无效。\n必须为正整数。": "Error: invalid depth limit.\nMust be a positive integer.",
        "错误：份数无效。\n必须是不小于 1 的整数。": "Error: invalid copies value.\nMust be an integer not less than 1.",
        "时长只能填数字与冒号，例如 0:00:05:00": "Duration may contain only digits and colons, e.g. 0:00:05:00",
        "确定把全部设置还原成默认值？": "Restore all settings to their default values?",
        "已重置：": "Reset: ",
        " 项设置还原成默认值": " settings restored to defaults",
        "\n跳过 ": "\nSkipped ",
        " 项（控件已失效，或该项没有默认值记录）": " (the control is no longer valid, or no default value was recorded)",
        "无法注册收尾函数": "Cannot register cleanup function",
        "中文": "Chinese",
        "无视频（空层/相机/灯光）": "No video (null/camera/light)",
        "不是视频图层": "Not a video layer",
        "已关闭显示": "Video off",
        "当前时间不在图层区间内": "Current time is outside the layer range",
        "没有图层": "No layer",
        "遮罩「": "Mask \"",
        "」在图层「": "\" on layer \"",
        "」上找不到（已改名或删除？）": "\" not found (renamed or deleted?)",
        "读不到遮罩路径值（": "Cannot read mask path value (",
        "遮罩路径没有顶点数组": "Mask path has no vertex array",
        "」是空路径（0 个顶点）": "\" is an empty path (0 vertices)",
        "这个 AE 没有 AVLayer.sourcePointToComp（需要 AE 13.2 以上），无法把遮罩顶点换算到合成空间": "This AE does not have AVLayer.sourcePointToComp (requires AE 13.2 or later), so mask vertices cannot be converted to comp space",
        "遮罩顶点的坐标换算全部失败（sourcePointToComp 抛异常）": "All mask vertex coordinate conversions failed (sourcePointToComp threw an exception)",
        "配套插件没有应答": "Companion plugin did not respond",
        "读不到合成尺寸": "Cannot read comp dimensions",
        "原因未知": "Reason unknown",
        "没找到菜单命令「": "Could not find the menu command \"",
        "」（插件未安装，或装了但没重启 AE）": "\" (plugin not installed, or installed but AE was not restarted)",
        "创建 IPC 目录失败（Folder.temp 不可用）": "Failed to create the IPC directory (Folder.temp unavailable)",
        "无法构造 IPC 文件对象": "Cannot construct IPC file objects",
        "写 ": "Writing ",
        " 失败（": " failed (",
        "插件没有写回 ": "Plugin did not write back ",
        "（命令已执行但无应答；协议版本不匹配？）": " (the command was executed but there was no response; protocol version mismatch?)",
        "应答的 nonce 对不上（疑似残留文件或其它工具占用同一目录）": "The response nonce does not match (possibly a stale file, or another tool using the same directory)",
        "应答来自未知插件「": "Response came from unknown plug-in \"",
        "」（应当是 QuickComp；": "\" (expected QuickComp; ",
        "若装的是旧的 QuickCompCrop.aex，请替换为 plugin\\build\\Release\\QuickComp.aex）": "If the old QuickCompCrop.aex is installed, replace it with plugin\\build\\\\Release\\\\QuickComp.aex)",
        ") 抛异常：": ") threw: ",
        " [应答: ": " [response: ",
        "应答里没有这一帧": "No such frame in the response",
        "应答行格式不对：": "Invalid response line format: ",
        "应答行数值不合法：": "Invalid numeric value in response line: ",
        "应答框非法（l>r 或 t>b）：": "Invalid response box (l>r or t>b): ",
        "读不到合成属性": "Cannot read comp properties",
        "app.executeCommand 失败：": "app.executeCommand failed: ",
        "插件第 ": "Plugin batch ",
        " 批没有应答（": " did not respond (",
        " 帧，t=": " frames, t=",
        " 起）": " onwards)",
        "（本会话内不再尝试插件后端）": " (the plugin backend will not be retried in this session)",
        "插件应答无法解析": "Cannot parse plugin response",
        "插件报错": "Plugin error",
        "合成尺寸在测量期间变了（脚本认为 ": "Comp size changed during measurement (script says ",
        "，插件读到 ": ", plugin read ",
        "插件测第 ": "Plugin test frame ",
        " 帧失败：": " failed: ",
        "没有合成": "No comp",
        "图层/遮罩位置非法": "Layer/mask index out of range",
        "插件 v": "Plugin v",
        " 不认识 maskSpace（要插件 1.0.0 以上）": " does not recognize maskSpace (requires plugin 1.0.0 or later)",
        "插件没有应答（遮罩测量）——命令未触发或插件没能写盘": "The plugin did not respond (mask measurement) — the command was not triggered or the plugin could not write to disk",
        "插件应答里没有可用的遮罩框（maskL/T/R/B）": "The plugin response contains no usable mask box (maskL/T/R/B)",
        "插件给的遮罩框是反的（": "Plug-in returned an inverted mask box (",
        "插件：": "Plugin: ",
        "测量后端不可用": "Measurement backend unavailable",
        "细化失败：": "Refinement failed: ",
        "；扫描精度 1/": "; scan quality 1/",
        "（扫 ": " (scanned ",
        " 帧 → 边界候选 ": " frames → boundary candidates ",
        " 帧按全分辨率复测 ": " frames re-measured at full resolution)",
        " 帧）": " frames)",
        "，结果与逐帧全分辨率测量逐像素一致": ", result matches per-frame full-resolution measurement pixel for pixel",
        "，候选过多已均匀采样，结果**近似**（误差上界 ": ", too many candidates, sampled uniformly; the result is **approximate** (error upper bound ",
        " 像素，偏向多留）": " px, biased toward keeping more)",
        "；扫描精度 1（逐帧全分辨率）": "; scan quality 1 (every frame at full resolution)",
        "；内容已铺满画幅（第 ": "; content already fills the frame (pass ",
        " 帧即判定边界不可能再扩大），剩余帧未扫描": " frames, after which the bounds could no longer expand), the remaining frames were not scanned",
        "；首帧（全分辨率）即测出内容已铺满画幅，未做逐帧扫描": "; the first frame (full resolution) already showed that the content fills the frame, so no per-frame scan was done",
        "；其中 ": "; of which ",
        " 帧的边界已在已知并集内，未渲染即作答（结果不受影响）": " frames had bounds already inside the known union and were answered without rendering (results unaffected)",
        "插件没有应答（协议不匹配或命令未触发）": "The plugin did not respond (protocol mismatch or the command was not triggered)",
        "；response.txt 里只有残留应答（其 nonce=": "; response.txt contains only a stale response (its nonce=",
        "无": "None",
        "，本次 nonce=": ", this time nonce=",
        "）——命令很可能没被触发": ") - the command was most likely not triggered",
        "；response.txt 不存在——命令未触发或插件未能写盘": "; response.txt does not exist — the command was not triggered or the plugin could not write to disk",
        "插件应答没有可用的新尺寸": "Plug-in response has no usable new dimensions",
        "插件报告裁到 ": "Plugin reported cropping to ",
        "，但回读合成是 ": ", but the comp read-back is ",
        "（尺寸未生效或中途被改动）": " (dimensions did not take effect or were changed midway)",
        "根图层#": "Root layer #",
        "⚠ 插件报告「校正 ": "⚠ Plug-in reported \"correction of ",
        " 个引用该合成的图层、同步 ": " layers referencing this comp, synced ",
        " 条遮罩」，但脚本在整个工程里找不到任何引用「": " masks\", but the script cannot find any layer in the whole project that references \"",
        "」的图层": "\"",
        "——插件把该合成自己的图层当成了引用层：它们的「位置」被写回裁前值": " — the plugin treated the comp's own layers as reference layers: their \"Position\" was written back to the pre-crop values",
        "（画面被留在新画幅外）、遮罩被整体平移（与画面错位）。": " (the picture was left outside the new frame), and the mask was shifted as a whole (misaligned with the picture).",
        "请用 Ctrl+Z 撤销，并把这份报告发回定位。": "Press Ctrl+Z to undo, and send this report back for diagnosis.",
        "原生裁剪（QuickComp.aex v": "Native crop (QuickComp.aex v",
        "）：改尺寸 + 空层整体平移 + ": "): resize + whole-scene shift via null layer + ",
        "嵌套引用锚点/位置/遮罩重投影全部由 AEGP 在 AE 进程内一次完成": "Nested reference anchor point/position/mask reprojection is all done by the AEGP inside the AE process in one pass",
        "图层 ": "Layer ",
        "位移为 0": "Offset is 0",
        " 位置": " Position",
        "：扩展 ": ": expanding by ",
        " 像素后超出合成尺寸上限 30000，已忽略「扩展」": " px would exceed the comp size limit of 30000, so \"Expand\" was ignored",
        "场景无需平移：内容已在留白位上（位移 0）": "No scene shift needed: the content is already at the padded position (shift 0)",
        "场景整体平移：": "Whole-scene shift: ",
        " 个根图层挂到临时空层、空层偏移 (": " root layers parented to a temporary null, null offset (",
        ")、删空层后由宿主把位移烘焙进各图层（插件按「挂上即随平移」计 ": "), after deleting the null layer the host bakes the shift into each layer (the plugin counts it as \"attached, therefore moves with the shift\" ",
        " 个，未挂上的见错误项）": " moved, unparented ones are listed in the errors)",
        "场景整体平移：空层法 —— ": "Whole-scene shift: null method — ",
        " 个根图层挂到临时空层「": " root layers parented to temporary null \"",
        "」、空层偏移 (": "\", null offset (",
        ")、删空层后由宿主把位移烘焙进各图层；回读校验 ": "), after deleting the null layer the host bakes the shift into each layer; read-back verification ",
        " 个生效": " took effect",
        "场景整体平移：回退逐层写位置（空层法不可用：": "Whole-scene shift: falling back to writing each layer's position (null-layer method unavailable: ",
        "），位移 (": "), offset (",
        ")，回读校验 ": "), read-back check: ",
        "，其中 ": ", of which ",
        " 个由兜底回写补齐": " repaired by fallback write-back",
        "位置带表达式的根图层 ": "Root layers with an expression on position: ",
        " 个（": " (",
        "）：位移加在父级空层上、删空层后写入的是基础值，表达式不基于 value 时画面不会移动，请复核": "): the shift is added to the parent null, and after deleting the null only the base value is written; if the expression is not based on value the picture will not move, please verify",
        "裁剪必须用插件完成，但插件不可用": "Cropping must be done by the plugin, but the plugin is unavailable",
        "。安装 QuickComp.aex 并重启 AE 后重试。": ". Install QuickComp.aex and restart AE, then retry.",
        "原生裁剪抛异常：": "Native crop threw: ",
        "原生裁剪未完成（": "Native crop could not be completed (",
        "合成可能已改动，请先按 Ctrl+Z 撤销。": "The comp may have been modified. Press Ctrl+Z to undo.",
        "合成未被改动，可直接重试。": "The comp was not modified; you can retry directly.",
        "裁剪尺寸无效或超出 30000 像素": "The crop size is invalid or exceeds 30,000 pixels",
        "父合成对该 3D 场景启用了折叠变换": "A parent comp uses this 3D scene with Collapse Transformations enabled",
        "{0} 3D 场景": "{0} 3D Scene",
        "3D 场景保留在预合成「{0}」": "3D scene kept in precomp \"{0}\"",
        "3D 场景已跳过「扩展」": "Expand skipped for the 3D scene",
        "空层法不可用（": "Null object method unavailable (",
        "）：已回退逐层写位置": "): fell back to writing positions layer by layer",
        "遮罩": "Mask ",
        " 锚点": " Anchor Point",
        "关键帧": "Keyframes",
        "：锚点 ": ": anchor point ",
        " 条": " masks",
        "取不到变换属性": "Cannot read transform properties",
        "取不到锚点 / 缩放 / 位置属性": "Cannot read anchor point / scale / position properties",
        "锚点有关键帧或表达式": "Anchor point has keyframes or an expression",
        "旋转有关键帧或表达式": "Rotation has keyframes or an expression",
        "缩放有关键帧或表达式": "Scale has keyframes or an expression",
        "3D 图层的 X/Y 轴旋转或方向非 0（锚点补偿不再是 2D 平移）": "3D layer has non-zero X/Y rotation or orientation (anchor point compensation is no longer a 2D translation)",
        "已开启自动定向（旋转由运动路径决定）": "Auto-Orient is enabled (rotation is determined by the motion path)",
        "斜切非 0": "Skew is not 0",
        "读不到缩放数值": "Cannot read scale value",
        "非等比缩放 + 旋转（单一平移无法精确补偿）": "Non-uniform scale + rotation (a single translation cannot compensate exactly)",
        "取不到位置属性": "Cannot obtain position property",
        "位置带表达式": "Position has an expression",
        "读不到锚点数值": "Cannot read anchor point value",
        "锚点数值格式异常": "Invalid anchor point value format",
        "取不到图层所在的合成（无法算画幅中心）": "Cannot get the comp containing the layer (cannot compute the frame center)",
        "宿主不支持 compPointToSource（画幅中心口径不可用）": "The host does not support compPointToSource (frame-center basis unavailable)",
        "画幅中心的换算结果异常": "Invalid conversion result for frame center",
        "读不到它引用的合成尺寸": "Cannot read the referenced comp dimensions",
        "没有内容框（空层 / 相机 / 灯光）": "No content bounds (null layer / camera / light)",
        "内容框读不到宽高": "Cannot read content box width/height",
        "内容框为空（宽或高为 0）": "Content box is empty (width or height is 0)",
        "位置写不进去（表达式或已锁定）": "Cannot write position (expression or locked)",
        "锚点写不进去（已锁定）": "Cannot write anchor point (locked)",
        "时间轴上选中的合成图层": "comp layer selected in Timeline",
        "项目里所有引用它的合成图层": "All comp layers in the project that reference it",
        "锚点居中：没有引用「": "Center anchor: no comp layer references \"",
        "」的合成图层（它没被别的合成当素材用），没有可居中的对象": "\" in any comp layer (it is not used as footage by other comps); there is nothing to center",
        "锚点居中失败：「": "Center anchor failed: \"",
        "锚点居中：": "Center anchor: ",
        " 个合成图层（": " comp layers (",
        "）的锚点移到": ") had their anchor points moved to ",
        "、位置同步平移（画面不动）—— ": ", position shifted in sync (picture does not move) — ",
        " 等": " etc.",
        "锚点居中：另有 ": "Center anchor: another ",
        " 个合成图层的锚点本来就在": " comp layers already had their anchor point at ",
        "（未改动）": " (unchanged)",
        "锚点居中：临时解锁 ": "Center anchor: temporarily unlocked ",
        " 个锁定图层参与处理（处理完已锁回）": " locked layers took part in the processing (re-locked afterwards)",
        "锚点居中失败 ": "Center anchor failed for ",
        " 个：": ": ",
        "锚点居中跳过 ": "Center anchor skipped for ",
        "读取合成尺寸失败": "Failed to read comp dimensions",
        "：合成里没有图层": ": comp has no layers",
        "像素级 alpha 扫描（配套插件 QuickComp.aex：": "Pixel-level alpha scan (companion plugin QuickComp.aex: ",
        "AEGP 渲染帧 → 直接读渲染缓冲的 alpha 平面；无 PNG 编码/落盘/PowerShell/解码。": "AEGP renders frames → reads the alpha plane of the render buffer directly; no PNG encoding/writing to disk/PowerShell/decoding.",
        "遮罩/混合模式/轨道遮罩/调整层/相机透视按最终画面生效）": "masks/blend modes/track mattes/adjustment layers/camera perspective are applied to the final picture)",
        "：测量失败 —— ": ": measurement failed — ",
        "配套插件不可用": "Companion plugin unavailable",
        "\n 本版本只使用配套插件 QuickComp.aex 测量内容边界，不再回退 PNG 扫描 / 表达式取样：": "\n This version measures content bounds using only the companion plugin QuickComp.aex, with no fallback to PNG scanning / expression sampling: ",
        "请确认插件已装好并重启过 AE。合成未被改动，可直接重试。": "Make sure the plugin is installed and AE has been restarted. The comp was not modified; you can retry directly.",
        " 秒处没有可裁剪的内容（检查 ": " s has no croppable content (checked ",
        " 个图层）": " layers)",
        "\n 跳过 ": "\n Skipped ",
        "：裁剪未完成，合成可能已改动\n ": ": crop incomplete. The comp may have been modified\n ",
        "：原生裁剪未能完成（合成未被改动）\n ": ": native crop could not be completed (comp was not modified)\n ",
        "请用 Ctrl+Z 撤销后重试": "Press Ctrl+Z to undo, then try again",
        " 已被内容铺满": " is completely filled with content",
        "（「扩展」": " (after \"Expand\" of ",
        " 像素后）": " px)",
        "，留白 0 → ": ", padding 0 → ",
        "最终裁剪是空操作，这次画幅改动只来自「扩展」": "The final crop was a no-op; this frame change came only from \"Expand\"",
        "无需裁剪，合成未改动": "No crop needed; comp unchanged",
        "（采样时间 ": " (sampled at ",
        " 秒）": " s)",
        "（原 ": " (was ",
        "，内容框 ": ", content box ",
        "，留白 ": ", padding ",
        "，采样时间 ": ", sample time ",
        "\n 「扩展」": "\n \"Expand\" ",
        " 像素：画幅先扩到 ": " px: frame first expanded to ",
        " 再找内容（原本画幅外 ": " searching for content (content within ",
        " 像素内的内容已纳入边界）": " px beyond the original frame is included in the bounds)",
        // 递归裁剪的两阶段文案（先统一扩展、再逐个裁剪）
        "统一扩展「": "Expanding \"",
        "已扩展「": "Expanded \"",
        " 像素…": " px…",
        "扩展抛异常：": "Expand threw: ",
        "「扩展」{0} 像素：整批 {1} 个合成先统一外扩画幅，再逐个裁剪": "\"Expand\" {0} px: the whole batch of {1} comp(s) is expanded first, then each comp is cropped",
        "\n 测量：": "\n Measurement: ",
        " 个未选图层无法临时隐藏，其内容仍计入了边界": " unselected layers could not be hidden temporarily; their content is still included in the bounds",
        "\n ⚠ 根图层位置全部未按位移生效（见下方错误项）：嵌套引用已保持裁前数值（父合成画面不动），但合成内画面会有位移，请把上面的错误项发回给开发者定位": "\n ⚠ No root layer position took effect from the offset (see the errors below): nested references keep their pre-crop values (the parent comp image does not move), but the image inside the comp will shift; please send the error list above back to the developer for diagnosis",
        "\n 已校正 ": "\n Corrected ",
        " 个嵌套引用图层：锚点 = 裁前快照 + 内容位移、位置 = 裁前快照": " nested reference layers: anchor point = pre-crop snapshot + content offset, position = pre-crop snapshot",
        "、遮罩路径 ": ", ",
        " 条同步平移": " mask paths shifted in sync",
        "（回读校验通过），父合成画面不位移": "(read-back verified), the parent comp image does not shift",
        "\n ⚠ 嵌套引用校正 ": "\n ⚠ Nested reference correction: ",
        " 个通过，未通过的见错误项": " passed; see the error list for failures",
        "\n ⚠ 有 ": "\n ⚠ ",
        " 条遮罩路径未同步平移（见错误项）": " mask paths were not shifted in sync (see the error list)",
        "\n 已临时解锁 ": "\n Temporarily unlocked ",
        " 个锁定图层参与平移（裁完保持锁定状态）": " locked layers for the shift (they stay locked after the crop)",
        "\n 按全部 ": "\n Computed from all ",
        " 个图层计算": " layers",
        "\n 只按所选 ": "\n Only the selected ",
        " 个图层计算，另有 ": " layers computed, plus ",
        " 个未选图层，超出新画幅的部分会被裁掉（Ctrl+Z 可撤销）": " unselected layers; the parts outside the new frame will be cropped (Ctrl+Z to undo)",
        " 个图层：": " layers: ",
        "\n 有 ": "\n ",
        " 项未能按预期处理：": " items were not processed as expected: ",
        "\n 尺寸未变化：内容宽高已占满画幅，仅内容位置平移到了留白处": "\n Size unchanged: the content width and height already fill the frame; only the content position was moved to the padded area",
        "\n 尺寸未变化：内容已经占满该内容框对应的画幅": "\n Size unchanged: the content already fills the frame of that content bounds",
        "请先选中要裁剪的合成：\n\n· 在时间轴里选中合成图层 → 裁它引用的嵌套合成\n· 或在项目面板里选中合成": "Select the comp to crop first:\n\n· Select a comp layer in the Timeline → crop the nested comp it references\n· Or select a comp in the Project panel",
        "裁剪合成：单帧": "Crop comp: single frame",
        "处理失败：": "Processing failed: ",
        "单帧（v": "Single frame (v",
        "）：处理 ": "): processed ",
        " 个合成，其中 ": " comps, of which ",
        " 个尺寸有变化": " changed size",
        "快速放大（v": "Quick Enlarge (v",
        "请先打开一个合成，或在项目面板里选中合成": "Open a comp first, or select comps in the Project panel",
        "\n（未选中合成图层，按当前打开的合成处理；在时间轴里选中合成图层可放大它引用的子合成）": "\n(No comp layer selected; the currently open comp is used. Select a comp layer in the Timeline to enlarge the nested comp it references)",
        "「快速放大」的像素数必须大于 0：请在「选项 · 裁剪合成」里填写（默认 100）。": "The Quick Enlarge padding must be greater than 0: set it in Options · Crop Comp (default 100).",
        "{0} → {1}×{2}（原 {3}×{4}，四周各 +{5} 像素）": "{0} → {1}×{2} (was {3}×{4}, +{5} px on each side)",
        "{0}：未放大（画幅保持 {1}×{2}）": "{0}: not enlarged (frame stays {1}×{2})",
        " 个锁定图层参与平移（处理后保持锁定状态）": " locked layers for the shift (they stay locked after the change)",
        "\n ⚠ 引用层校验异常，画幅可能不对，请按 Ctrl+Z 撤销": "\n ⚠ Reference-layer check failed; the frame may be wrong. Press Ctrl+Z to undo",
        "\n（未选中合成，按当前打开的合成处理；在项目面板里选中合成可批量裁剪）": "\n(No comp selected; the currently open comp will be used. Select comps in the Project panel to batch crop)",
        "（合成 ": "(comp ",
        "：读取合成属性失败": ": failed to read comp properties",
        "：合成时长为 0，无可分析内容": ": comp duration is 0, nothing to analyze",
        "正在启动逐帧测量（共 ": "Starting frame-by-frame measurement (",
        " 帧）…": " frames)...",
        "精测边界帧 ": "Refining boundary frame ",
        "第 ": "Frame ",
        " 帧": "",
        "像素级 alpha 扫描（配套插件 QuickComp.aex：AEGP 逐帧渲染 → ": "Pixel-level alpha scan (companion plugin QuickComp.aex: AEGP per-frame render → ",
        "直接读渲染缓冲 alpha 平面，无 PNG 编码/落盘/PowerShell/解码）": "reads the render buffer alpha plane directly, with no PNG encoding/writing to disk/PowerShell/decoding)",
        "扫描精度 1/": "Scan quality 1/",
        " 的边界候选帧有 ": " boundary candidate frames have ",
        " 个、超过自适应上限，已均匀采样：": ", above the adaptive limit, uniformly sampled: ",
        " 帧全分辨率复测 + 其余帧用低精度框兜底。": " frames were re-measured at full resolution + the remaining frames used low-precision bounds as a fallback.",
        "内容一定不会被裁掉，但画面四周可能比真实内容多留最多 ": "The content will never be cropped, but the frame may keep up to ",
        " 像素。要逐像素精确请把「扫描精度」设为「1（全分辨率）」。": " px. For pixel-exact results, set \"Scan Quality\" to \"1 (Full Resolution)\".",
        "：已取消（扫描了 ": ": cancelled (scanned ",
        " 帧，已扩展画幅，可撤销）": " frames. The expansion can be undone)",
        " 帧，合成未做任何改动）": " frames, no changes were made to the comp)",
        " 秒（逐帧扫描 ": " sec (frame-by-frame scan: ",
        " 帧）没有任何可裁剪的内容": " frames) have no croppable content",
        "（其中 ": " (of which ",
        " 帧求值失败": " frames failed to evaluate",
        "正在按内容边界原生裁剪「": "Native cropping to content bounds for \"",
        "，全时段内容框 ": ", full-range content box ",
        "\n 逐帧扫描 ": "\n Frame-by-frame scan: ",
        " 帧（": " frames (",
        " 再逐帧找内容（原本画幅外 ": " searching for content frame by frame (content within ",
        "\n 按全部图层计算": "\n Computed from all layers",
        "\n 只按所选图层计算（未选图层在分析期间被临时隐藏），超出新画幅的部分会被裁掉（Ctrl+Z 可撤销）": "\n Computed from the selected layers only (unselected layers are temporarily hidden during analysis); parts outside the new frame will be cropped (Ctrl+Z to undo)",
        " 项未能处理：": " items could not be processed: ",
        "\n 尺寸未变化：全时段内容框加留白后已与画幅一致": "\n Size unchanged: the content bounds over the full time range plus padding already match the frame",
        "」裁剪完成": "\" crop complete",
        "请先选中要全片裁切的合成：\n\n· 在时间轴里选中合成图层 → 裁它引用的嵌套合成\n· 或在项目面板里选中合成": "Select the comp to crop over the full range first:\n\n· Select a comp layer in the Timeline → crop the nested comp it references\n· Or select a comp in the Project panel",
        "裁剪合成：全片": "Crop comp: full range",
        "正在处理「": "Processing \"",
        "已取消": "Canceled",
        "完成（": "Done (",
        " 个合成有失败项，详见报告）": " comps have failures, see the report)",
        "全部完成": "All done",
        "已取消：剩下的合成未处理（已完成部分的改动可用 Ctrl+Z 撤销）": "Cancelled: the remaining comps were not processed (changes to the completed part can be undone with Ctrl+Z)",
        "全片（v": "Full range (v",
        "\n（未选中合成，按当前打开的合成处理；在项目面板里选中合成可批量处理）": "\n(No comp selected; the currently open comp will be used. Select comps in the Project panel to batch process)",
        "蒙版裁剪需要选中图层：请先在时间轴里打开该图层所在的合成": "Mask crop requires a selected layer: first open the comp containing this layer in the Timeline",
        "请先在时间轴里选中 1 个带遮罩的图层\n\n（蒙版裁剪按图层上的遮罩取边界，一次只能一个图层）": "First select 1 layer with a mask in the Timeline\n\n(Mask crop takes its bounds from the mask on the layer; only one layer at a time)",
        "蒙版裁剪一次只能处理 1 个图层，当前选中了 ": "Mask crop can only handle 1 layer at a time; currently selected ",
        " 个，请只选一个": ", please select only one",
        "图层「": "Layer \"",
        "」没有遮罩": "\" has no mask",
        "目标合成：图层所在的合成「": "Target comp: the comp containing the layer \"",
        "」（选中的不是预合成引用图层，没有源合成可裁）": "\" (the selection is not a precomp reference layer, so there is no source comp to crop)",
        "目标合成：选中图层引用的嵌套合成「": "Target comp: the nested comp referenced by the selected layer \"",
        "」（不是它所在的父合成「": "\" (not its parent comp \"",
        "」上找不到遮罩「": "\" has no mask \"",
        "」（已改名或删除？）": "\" (renamed or deleted?)",
        "插件原生（图层 index ": "Plug-in native (layer index ",
        "、遮罩 #": ", mask #",
        "图层空间＝源合成像素空间": "layer space = source comp pixel space",
        "合成空间": "comp space",
        "⚠ 插件与脚本算出的遮罩框相差 ": "⚠ Plugin and script mask boxes differ by ",
        " 像素（插件 ": " px (plugin ",
        "，脚本 ": ", script ",
        "）：已按插件结果裁剪，若画面不对请把此行发回": "): cropped according to the plugin result; if the picture is wrong, please send this line back",
        "插件没给遮罩框（": "Plugin did not provide a mask box (",
        "）：改用脚本 DOM 换算": "): switching to script DOM conversion",
        "（注意：裁剪本身仍要插件，插件不可用时裁剪会失败）": " (note: the crop itself still requires the plugin; if the plugin is unavailable the crop will fail)",
        "脚本 DOM 换算（": "Script DOM conversion (",
        " 顶点，": " vertices, ",
        " 号图层、": " (layer no.), ",
        "遮罩框无法计算": "could not calculate the mask box",
        "」取不到外接框：": "\" — bounding box unavailable: ",
        "\n\n诊断：\n· ": "\n\nDiagnostics:\n· ",
        "裁剪合成：蒙版": "Crop comp: mask",
        "蒙版（v": "Mask (v",
        "）：原生裁剪未能完成": "): native crop could not be completed",
        "，合成「": ". Comp \"",
        "」可能已改动": "\" may have been modified",
        "（合成「": "(comp \"",
        "」未被改动）": "\" was not modified)",
        "」未能删除": "\" could not be deleted",
        "）：按遮罩「": "): cropped by mask \"",
        "」（在图层「": "\" (on layer \"",
        "」上）裁剪 ": "\"): ",
        "，遮罩框 ": ", mask box ",
        " 秒，边界取自": " sec, bounds from ",
        "\n已校正 ": "\nCorrected ",
        "\n⚠ 嵌套引用校正 ": "\n⚠ Nested reference correction: ",
        "\n⚠ 有 ": "\n⚠ ",
        "\n⚠ 根图层位置全部未按位移生效（见下方错误项）：嵌套引用已保持裁前数值（父合成画面不动）；请把错误项发回给开发者定位": "\n⚠ No root layer position took effect from the offset (see the errors below): nested references keep their pre-crop values (the parent comp picture does not move); please send the error items back to the developer for diagnosis",
        "\n已临时解锁 ": "\nTemporarily unlocked ",
        "\n已删除遮罩「": "\nDeleted mask \"",
        "\n尺寸未变化：遮罩框宽高已与画幅一致，仅内容位置平移到了留白处": "\nSize unchanged: the mask box width and height already match the frame; only the content position was moved to the padded area",
        "\n尺寸未变化：遮罩框已经与当前画幅一致": "\nSize unchanged: the mask box already matches the current frame",
        "\n有 ": "\n",
        "：时长无法修改 ": ": duration could not be changed ",
        "缩放": "Scale",
        "完成：匹配 ": "Done: matched ",
        " 个图层，目标时长 ": " layers, target duration ",
        "嵌套预合成 ": "Nested precomps ",
        " 个": "",
        "缩放嵌套图层 ": "Scaled nested layers: ",
        "跳过锁定图层 ": "Skipped locked layers: ",
        "缩放失败 ": "Scale failed: ",
        "失败 ": "Failed: ",
        "错误：": "Error: ",
        "请先激活合成窗口": "Please activate a comp window first",
        "错误：目标时长必须大于 0，请把时间指示器移到需要的位置": "Error: target duration must be greater than 0; move the CTI to the desired position",
        "QuickComp - 匹配时长": "QuickComp - Match Duration",
        "中止：": "Aborted: ",
        "请在时间轴选中图层": "Select a layer in the Timeline",
        "选中的图层均已锁定，无法预合成": "All selected layers are locked; cannot pre-compose",
        "完成：成功 ": "Done: succeeded on ",
        "，失败 ": ", failed: ",
        "，跳过锁定图层 ": ", skipped locked layers: ",
        "，重新绑定原父级 ": "; re-bound original parents for ",
        " 个走了回退复制（AE 拒绝在撤销组里复制带父级 / 链接表达式的图层）": " used fallback copy (AE refuses to duplicate layers with parenting / linked expressions inside an undo group)",
        "\n\n错误信息：": "\n\nError information: ",
        "\n\n原父级未能重新绑定 ": "\n\nOriginal parents could not be re-bound: ",
        "\n（预合成已创建；为避免画面跳位已保持未挂状态，请手动设置父级）": "\n(The precomp has been created; to avoid a picture jump it was left unparented, please set the parent manually)",
        "请在时间轴选中要解除的预合成图层": "Select the precomp layer to un-precompose in the Timeline",
        "选中的图层中没有可解除的预合成图层。\n\n": "None of the selected layers can be un-precomposed.\n\n",
        "请选择单个合成": "Select a single comp",
        "QuickComp - 解除预合成": "QuickComp - Un-precompose",
        "找不到图层「": "Layer not found: \"",
        "已开启时间重映射": "Time Remapping is enabled",
        "时间伸缩 ": "Time Stretch ",
        "空预合成": "Empty precomp",
        "setParentWithJump 未生效": "setParentWithJump had no effect",
        "当前 AE 版本不支持 setParentWithJump": "This AE version does not support setParentWithJump",
        "；且无法读取变换属性，已放弃回退": "; transform properties could not be read, so the fallback was abandoned",
        "；回退方式也未能设置父级": "; fallback method also failed to set the parent",
        "；回退失败：": "; fallback failed: ",
        "读不到变换属性": "Cannot read transform property",
        "预合成图层是 3D 图层": "Precomp layer is a 3D layer",
        "预合成图层启用了自动定向": "Precomp layer has Auto-Orient enabled",
        "预合成图层带有父级": "Precomp layer has a parent",
        "预合成图层的变换带动画或表达式": "Precomp layer transform has animation or an expression",
        "读不到变换数值": "Cannot read transform value",
        "变换数值格式异常": "Invalid transform value format",
        "预合成图层带斜切": "Precomp layer has skew",
        "预合成图层带方向（Orientation）": "Precomp layer has an Orientation value",
        "预合成图层带 X/Y 轴旋转": "Precomp layer has X/Y axis rotation",
        "读不到子图层变换": "Cannot read child layer transform",
        "子图层是 3D 图层": "Child layer is a 3D layer",
        "读不到子图层变换属性": "Cannot read child layer transform properties",
        "子图层位置已分离尺寸": "Child layer position has separated dimensions",
        "外层非等比缩放与子图层旋转叠加，无法精确烘焙": "Outer non-uniform scale combined with child layer rotation; cannot be baked exactly",
        "子图层变换带表达式": "Child layer transform has an expression",
        "位置换算失败": "Position conversion failed",
        "缩放换算失败": "Scale conversion failed",
        "旋转换算失败": "Rotation conversion failed",
        "第": "Layer ",
        "层「": " \"",
        "」应为「": "\" should be \"",
        "提取图层未能按原顺序摆放（应插入到预合成图层的位置），请手动调整图层顺序（": "The extracted layers could not be arranged in their original order (they should be inserted at the precomp layer's position); please adjust the layer order manually (",
        "提取图层未摆到预合成图层的位置，轨道遮罩未重建（请先修正图层顺序）": "The extracted layers were not placed at the precomp layer's position, so track mattes were not rebuilt (fix the layer order first)",
        "层": "",
        "当前 AE 版本不支持 setTrackMatte：预合成图层自身的轨道遮罩只套到整组最上层，其余提取图层需手动确认": "This AE version does not support setTrackMatte: the precomp layer's own track matte is applied only to the topmost layer of the whole group; the other extracted layers must be confirmed manually",
        "有 ": "",
        " 个图层的轨道遮罩未能自动重建（": " layers whose track mattes were not rebuilt automatically (",
        "），请手动确认": "), please confirm manually",
        "预合成不透明度带动画/表达式，未合并到子图层": "Precomp opacity is animated/has expressions; not merged into the child layers",
        "_变换": "_Transform",
        "」的变换无法烘焙（": "\" transform cannot be baked (",
        "），提取图层保持原变换；需要保留可改用「控制空层」": "), the extracted layers keep their original transforms; if you need to keep the transform, use \"Control Null\" instead",
        "」的变换已丢弃（变换方式选「丢弃」）": "\" transform was discarded (transform mode set to \"Discard\")",
        "」变换未烘焙：": "\" transform not baked: ",
        "内部父子链接失败：找不到副本（子「": "Internal parent-child link failed: copy not found (child \"",
        "内部父子链接失败：找不到图层（子「": "Internal parent-child link failed: layer not found (child \"",
        "」← 父「": "\" ← parent \"",
        "内部父子链接失败：": "Internal parent link failed: ",
        "（子「": " (child \"",
        "，重建新合成内部父子链接 ": "; rebuilt parent links inside the new comp: ",
        "，重建轨道遮罩 ": "; rebuilt track mattes: ",
        "」的轨道遮罩层「": "\" has a track matte layer \"",
        "」不在这次打包的范围里，新合成里引用不到它，已撤掉该遮罩": "\" that is not part of this pre-compose, so it cannot be referenced inside the new comp; that track matte was removed",
        "轨道遮罩未能重建：找不到遮罩图层「": "Track matte not rebuilt: the matte layer \"",
        "轨道遮罩未能重建：找不到遮罩层「": "Track matte not rebuilt: the matte layer \"",
        "」（原图层不在，也没找到它的替身）": "\" (the original layer is gone and no stand-in was found)",
        "找不到遮罩层": "Matte layer not found",
        "找不到刚创建的预合成图层「": "The precomp layer just created was not found: \"",
        "找不到要打包的图层": "No layer to pre-compose was found",
        "找不到要打包的图层「": "Layer to pre-compose not found: \"",
        "要打包的图层与记录对不上（记录「": "The layer about to be pre-composed does not match the recorded one (recorded \"",
        "」实际「": "\" actual \"",
        "」），请手动确认": "\"), please verify manually",
        "父级「": "parent \"",
        "」已被打包，但那一层的变换读不出来，画面可能位移": "\" was pre-composed too, but its transform cannot be read, so the picture may shift",
        "」的副本": "\" has no copy inside the new comp",
        "轨道遮罩未能重建（": "Track matte not rebuilt (",
        "图层顺序不满足旧版 AE 的「遮罩层在正上方」": "the layer order does not satisfy the legacy AE rule that the matte layer sit directly above",
        "\n\n⚠ 新合成内部有 ": "\n\n⚠ Inside the new comp, ",
        " 处未能照原样重建：": " item(s) could not be rebuilt exactly as they were: ",
        "\n（预合成已创建，请打开它手动确认）": "\n(The precomp has been created; please open it and check manually)",
        // 外部父级的变换搬进新合成（载体空层）：内容才会落在原位、合成里看得见
        "父级变换": "Parent transform",
        "外部父级的变换搬进新合成时出错，新合成里的内容可能不在画幅内": "Failed to move the external parent transform into the new comp; content inside the new comp may fall outside the frame",
        "」的父级读不出来（id 与名字都没有），新合成里的位置无法还原": "\" parent cannot be described (no id and no name), so its position inside the new comp cannot be restored",
        "没记下父级链": "the parent chain was not recorded",
        "空层建不出来": "a null object could not be created",
        "读不到那一级的变换属性": "that level's transform properties cannot be read",
        "搬过来的变换与父级本身对不上": "the transform moved over does not match the parent itself",
        "在世界里的位置读不出来（相机 / 灯光之类的父级）": "its position in the world cannot be read (a parent such as a camera or light)",
        "」在世界里的位置读不出来，新合成里的位置无法还原": "\" position in the world cannot be read, so its position inside the new comp cannot be restored",
        "内容落点与打包前对不上": "the content does not land where it was before pre-composing",
        "」的变换没能搬进新合成（": "\" transform could not be moved into the new comp (",
        "），新合成里的内容可能不在画幅内（父合成里的画面不受影响）": "); content inside the new comp may fall outside the frame (the picture in the parent comp is unaffected)",
        "」没能挂到父级变换上（": "\" could not be attached to the parent transform (",
        "」没能在新合成里落回原位": "\" could not land back in place inside the new comp",
        "挂上父级后画面被推动": "the picture was pushed after the parent was assigned",
        "，把外部父级变换搬进新合成 ": ", moved the external parent transform into the new comp: ",
        "，新合成里用空层承载父级变换 ": ", used null object(s) inside the new comp to carry the parent transform: ",
        " 组": " group(s)",
        "父级自己带关键帧 / 表达式，靠它跟随原动画": "the parent itself has keyframes / expressions, so they are what follows the original animation",
        "那几层的变换值反算不了，内容靠它留在原位（别删）": "those layers' transform values cannot be back-computed, so the content stays in place only thanks to them (do not delete)",
        "控制空层未能移到提取组正上方（已保留在合成顶部），请手动调整": "The control null could not be moved directly above the extracted group (it was kept at the top of the comp); please adjust manually",
        "找不到刚创建的控制空层，父子链接已跳过": "The control null just created was not found; parenting was skipped",
        "控制空层的父级链接失败：": "Failed to link parent for control null: ",
        "控制空层创建失败：": "Failed to create control null: ",
        "父子链接失败：找不到图层（子「": "Parent link failed: layer not found (child \"",
        "」/ 父「": "\" / parent \"",
        " 第": " layer ",
        "父子链接失败：": "Parent link failed: ",
        "」；实际父级=": "\"; actual parent = ",
        "」内含相机/灯光 ": "\" contains cameras/lights: ",
        " 个，提取后与父合成相机可能冲突，请检查": ", which may conflict with the parent comp camera after extraction; please check",
        "」内有轨道遮罩 ": " has track mattes at ",
        " 处，未能自动重建，请确认遮罩指向": " could not be rebuilt automatically; please verify their targets",
        "」内有父子链接 ": " has parent links at ",
        " 处，已重建 ": " instances, rebuilt ",
        " 处，其余未能建立（见下方注意），请确认父级指向": " instances; the rest could not be created (see the notes below), please verify the parent targets",
        "」开启了连续栅格化，提取后矢量缩放行为可能变化": "\" has Continuously Rasterize enabled; vector scaling behavior may change after extraction",
        "找不到要移除的预合成图层「": "Precomp layer to remove not found: \"",
        "移除「": "Failed to remove \"",
        "」失败：": "\" failed: ",
        "跳过非预合成图层 ": "Skipped non-precomp layers: ",
        "跳过不支持 ": "Skipped unsupported ",
        " 个：\n ": " items:\n ",
        "完成：解除 ": "Done: ",
        " 个预合成，提取 ": " precomps un-precomposed, extracted ",
        " 个图层": " layers",
        "新建变换控制空层 ": "Transform control nulls created: ",
        "变换已烘焙进 ": "Transform baked into ",
        " 个图层（未新建空层）": " layers (no new nulls created)",
        "变换未烘焙 ": "Transform not baked: ",
        " 个（见下方注意）": " (see notes below)",
        "重建轨道遮罩 ": "Rebuilt track mattes: ",
        " 处": "",
        "复制效果/遮罩 ": "Effects/masks copied: ",
        " 项": "",
        "（失败 ": " (failed ",
        " 项）": " items)",
        "效果/遮罩复制失败 ": "Effect/mask copy failed: ",
        "删除源合成 ": "Deleted source comps: ",
        "源合成仍被引用，未删除 ": "Source comps still referenced, not deleted: ",
        "源合成删除失败 ": "Failed to delete source comps: ",
        " 个预合成的提取图层顺序未能自动摆好（见下方注意）": " precomps whose extracted layer order could not be arranged automatically (see the notes below)",
        "重建源合成内的父子链接 ": "Rebuilt parent links inside source comps: ",
        " 处走了回退方案）": " took the fallback path)",
        " 个图层走了回退复制（AE 拒绝在撤销组里复制带父级 / 链接表达式的图层）": " layers used fallback copy (AE refuses to duplicate layers with parenting / linked expressions inside an undo group)",
        "父子链接未建立 ": "Parent links not established: ",
        " 个（见下方注意/错误）": " (see notes/errors below)",
        "父子链接 ": "Parent links: ",
        " 个走了回退方案（setParentWithJump 未生效，已用变换还原等效实现）": " used the fallback approach (setParentWithJump had no effect; the equivalent result was restored using transforms)",
        "提示：丢弃预合成图层的属性 ": "Note: discarded precomp layer properties: ",
        " 项（可在选项中改为「复制到子图层」）": " (can be changed to \"Copy to child layers\" in the options)",
        "注意：": "Notes: ",
        "未填写查找和替换内容": "No find/replace text entered",
        "排除正则无效：": "Invalid Exclude regex: ",
        "未填写分组文件夹名称": "No group folder name entered",
        "时间轴选中的合成图层": "comp layer selected in Timeline",
        "项目面板选中项": "items selected in the Project panel",
        "选中项包含非合成项，请只选择要复制的顶层合成。": "The selection contains non-comp items; please select only the top-level comps to copy.",
        "未找到要复制的合成。\n可在时间轴选中合成图层（嵌套合成），或在项目面板选中合成。": "No comp to copy was found.\nSelect a comp layer in the Timeline (nested comp), or select comps in the Project panel.",
        "份数无效，必须是不小于 1 的整数。": "Invalid copies value; must be an integer not less than 1.",
        "错误\n": "Error\n",
        "QuickComp - 完整复制": "QuickComp - Full Copy",
        "正在复制...": "Copying...",
        "正在更新表达式...": "Updating expressions...",
        "复制完成": "Copy complete",
        "已中断": "Interrupted",
        " 个项已复制（来源：": " items copied (source: ",
        "，并已向当前合成加入 ": ", and added ",
        " 个副本图层": " copy layers to the current comp",
        "，更新了 ": ", updated ",
        " 个表达式": " expressions",
        "无效时长格式！请用 时:分:秒:帧": "Invalid duration format! Use hours:minutes:seconds:frames",
        "宽度和高度必须是正整数": "Width and height must be positive integers",
        "宽度和高度不能超过 30000": "Width and height cannot exceed 30000",
        "：图层锁定且无法解锁，未平移": ": layer is locked and cannot be unlocked, not shifted",
        "：Position 未能平移": ": Position could not be shifted",
        "：属性带表达式，已平移其基础值；若表达式不基于 value（如直接引用别的图层），": ": the property has an expression, and its base value was shifted; if the expression is not based on value (e.g. it references another layer directly), ",
        "画面仍会位移，请复核（补偿量 ": "The picture may still shift, please verify (compensation ",
        "：值不是数字，未平移": ": value is not a number, not shifted",
        "：属性带表达式，已平移其基础值；若表达式不基于 value，画面仍会位移，请复核（补偿量 ": ": the property has an expression, and its base value was shifted; if the expression is not based on value the picture may still shift, please verify (compensation ",
        "请选中合成：在时间轴里选合成图层，或在项目面板里选合成": "Please select a comp: select a comp layer in the Timeline, or select a comp in the Project panel",
        "错误：时长必须大于 0！": "Error: duration must be greater than 0!",
        "修改合成时长": "Change comp duration",
        "完成：共修改 ": "Done: changed ",
        " 个合成（含嵌套子合成），": " comps (including nested sub-comps), ",
        "共更新 ": "Updated ",
        " 个图层（含子合成图层），": " layers (including precomp layers), ",
        "所有时长已对齐至：": "All durations aligned to: ",
        "错误：帧率必须在 1-99 之间！": "Error: frame rate must be between 1-99!",
        "修改合成帧率": "Change comp frame rate",
        "完成：成功修改 ": "Done: successfully changed the frame rate of ",
        " 个合成的帧率（": " comps (",
        "修改合成尺寸": "Change comp dimensions",
        "完成：修改 ": "Done: resized ",
        " 个合成的尺寸（锚点：": " comps (anchor: ",
        "但有 ": " but ",
        " 项未能处理：\n": " items could not be processed:\n",
        "挂上父级后画面偏移": "Layer shifted after parenting",
        "；反算补偿方式也未能保持画面": "; inverse-compensation method also failed to preserve the image",
        "读不到变换属性，无法在挂父级时保持本地变换值": "Cannot read the transform properties, so the local transform values cannot be kept while parenting",
        "挂父级失败：": "Failed to set the parent: ",
        "挂父级未生效": "The parent was not applied",
        "；回退复制也失败：": "; fallback copy also failed: ",
        "找不到原父级「": "Original parent not found: \"",
        "按住 ": "Hold ",
        " 取消": " to cancel",
        "完成": "Done",
        "复制完成，但有 ": "Copy completed with ",
        " 个表达式错误：": " expression errors: ",
        "此脚本需要 Adobe After Effects CS3 或更高版本。": "This script requires Adobe After Effects CS3 or later.",

    };

    var qc_langCache = null;

    // 当前界面语言："zh"（默认，老用户看到的与以前完全一样）或 "en"
    function qc_lang() {
        if (qc_langCache == null) {
            var v = "";
            try {
                if (app.settings.haveSetting(tcd_scriptName, "uiLang")) {
                    v = String(unescape(app.settings.getSetting(tcd_scriptName, "uiLang")));
                }
            } catch (eL) { v = ""; }
            qc_langCache = (v === "en") ? "en" : "zh";
        }
        return qc_langCache;
    }

    function qc_saveLang(lang) {
        qc_langCache = (lang === "en") ? "en" : "zh";
        try { app.settings.saveSetting(tcd_scriptName, "uiLang", escape(qc_langCache)); } catch (eS) { }
    }

    // 文案：中文原样返回（中文路径逐字节不变），英文查表；表里没有的原样返回
    function qcT(zh) {
        if (zh == null) { return zh; }
        if (qc_lang() !== "en") { return zh; }
        var en = null;
        try { en = QC_I18N[zh]; } catch (eT) { en = null; }
        return (en == null) ? zh : en;
    }

    // 带占位符的文案：拼接出来的句子（`"共 " + n + " 个图层"`）在英文里语序常常不同，
    // 所以整句写成一个模板，占位符用 {0} {1}…，参数在第二个参数里按序给。
    // 中文界面下把占位符换成参数原样返回 —— 与直接拼接逐字节一致；英文查表用译好的模板。
    function qcTf(zhTemplate, args) {
        var tpl = zhTemplate;
        if (qc_lang() === "en") {
            var en = null;
            try { en = QC_I18N[zhTemplate]; } catch (eTf) { en = null; }
            if (en != null) { tpl = en; }
        }
        if (args == null) { return tpl; }
        var out = tpl;
        for (var i = 0; i < args.length; i++) {
            var v = (args[i] == null) ? "" : String(args[i]);
            // 不用 String.replace（`$&` 之类的替换模式会咬到内容），直接按标记切
            var mark = "{" + i + "}";
            var parts = out.split(mark);
            out = parts.join(v);
        }
        return out;
    }

    // 下拉项：显示用当前语言，**规范值**（qcKey）永远是传进来的中文 key
    function qc_addItem(drp, key, value) {
        var it = drp.add("item", qcT(key));
        try { it.qcKey = key; } catch (eK) { }
        if (value !== undefined) { try { it.value = value; } catch (eV) { } }
        return it;
    }

    // 下拉控件当前选中项的**规范值**：英文界面下也拿到中文，逻辑与偏好都不用改
    function qc_drpKey(drp) {
        try {
            if (drp == null || drp.selection == null) { return ""; }
            var it = drp.selection;
            if (it.qcKey != null) { return String(it.qcKey); }
            return String(it.text);
        } catch (eD) { return ""; }
    }

    // 把一棵控件树上的文案刷成当前语言（可来回切）：
    // · 只碰 text / helpTip 与下拉项显示名；EditText 的内容与 ListBox 的项是**数据**，不碰；
    // · 中文原值第一次见到时记在控件上（__qcZhText / __qcZhTip），之后切语言都从它出发 ——
    //   比「英文反查中文」稳：两条中文译成同一个英文也不会串；
    // · 只处理「表里有的」文案，动态算出来的字符串一律不碰。
    function qc_langize(root) {
        if (root == null) { return; }
        var stack = [root];
        var guard = 0;
        while (stack.length > 0 && guard < 4000) {
            guard++;
            var el = stack.pop();
            if (el == null) { continue; }

            var isEdit = false;
            try { isEdit = (el instanceof EditText); } catch (eIE) { isEdit = false; }
            try {
                if (!isEdit && typeof el.text == "string" && el.text !== "") {
                    if (el.__qcZhText != null) { el.text = qcT(el.__qcZhText); }
                    else if (QC_I18N[el.text] != null) { el.__qcZhText = el.text; el.text = qcT(el.text); }
                }
            } catch (eT) { }

            try {
                if (typeof el.helpTip == "string" && el.helpTip !== "") {
                    if (el.__qcZhTip != null) { el.helpTip = qcT(el.__qcZhTip); }
                    else if (QC_I18N[el.helpTip] != null) { el.__qcZhTip = el.helpTip; el.helpTip = qcT(el.helpTip); }
                }
            } catch (eH) { }

            try {
                var isList = false;
                try { isList = (el.type === "listbox"); } catch (eTy) { isList = false; }
                if (el.items != null && !isList) {
                    for (var i = 0; i < el.items.length; i++) {
                        var it = el.items[i];
                        if (it == null) { continue; }
                        if (it.qcKey == null && QC_I18N[it.text] != null) { it.qcKey = it.text; }
                        if (it.qcKey != null) { it.text = qcT(it.qcKey); }
                    }
                }
            } catch (eI) { }

            try {
                if (el.children != null) {
                    for (var c = 0; c < el.children.length; c++) { stack.push(el.children[c]); }
                }
            } catch (eC) { }
        }
    }

    // -- Prototypes
    if (typeof String.prototype.startsWith != 'function') {
        String.prototype.startsWith = function (str) {
            return this.indexOf(str) == 0;
        };
    }

    if (typeof String.prototype.endsWith != 'function') {
        String.prototype.endsWith = function (str) {
            return this.slice(-str.length) == str;
        };
    }

    // 获取标签颜色名称（固定 16 项：下标 i 对应 AE 标签索引 i+1，顺序不可打乱）
    // 说明：AE 的标签名称偏好（"Label Preference Text Section N" / "Label Text ID 2 # i"）在
    // 中文等非英文界面下保存为 hex 编码的字节串，GBK 与 UTF-8 段可能同时存在；
    // getPrefAsString 可能返回原始 hex 文本、按错误字符集解码的乱码或正常文本。
    // 因此逐索引扫描全部偏好段，每个标签取第一个可读值；某标签全部不可读时回退内置名称，
    // 与 AE 中文界面「首选项 > 颜色标签」一致。返回列表恒为 16 项，且下标与标签索引一一对应。
    function tcd_getColorNames() {
        var fallback = [qcT("红色"), qcT("黄色"), qcT("浅绿色"), qcT("粉色"), qcT("淡紫色"), qcT("桃红色"), qcT("海泡沫"), qcT("蓝色"), qcT("绿色"), qcT("紫色"), qcT("橙色"), qcT("棕色"), qcT("紫红色"), qcT("青色"), qcT("砂岩"), qcT("深绿色")];
        var names = [];
        for (var z = 0; z < 16; z++) { names.push(""); }
        var prefKeyBase = "Label Preference Text Section ";
        var withType = parseFloat(app.version) >= 12;

        function tcd_hasPref(sec, key) {
            try {
                return withType
                    ? app.preferences.havePref(sec, key, PREFType.PREF_Type_MACHINE_INDEPENDENT)
                    : app.preferences.havePref(sec, key);
            } catch (e) { return false; }
        }

        function tcd_getPref(sec, key) {
            try {
                return withType
                    ? app.preferences.getPrefAsString(sec, key, PREFType.PREF_Type_MACHINE_INDEPENDENT)
                    : app.preferences.getPrefAsString(sec, key);
            } catch (e) { return ""; }
        }

        // hex 字节串 → 文本（按 UTF-8 解码）；非 hex 值原样返回（去掉首尾引号）
        function tcd_decodePrefLabel(val) {
            if (val == null) return "";
            val = val.replace(/^"+|"+$/g, "");
            if (/^[0-9a-fA-F]+$/.test(val) && val.length >= 4 && val.length % 2 === 0) {
                try {
                    var bytes = "";
                    for (var b = 0; b < val.length; b += 2) {
                        bytes += String.fromCharCode(parseInt(val.substring(b, b + 2), 16));
                    }
                    return decodeURIComponent(escape(bytes));
                } catch (e) { return ""; }
            }
            return val;
        }

        // 名称是否可读：不含替换字符，且含英文字母或中日韩文字（排除 hex 垃圾 / 乱码）
        function tcd_isReadableLabel(val) {
            if (val == null || val == "") return false;
            if (val.indexOf("\uFFFD") != -1) return false;
            return /[A-Za-z]/.test(val) || /[\u4E00-\u9FFF]/.test(val) ||
                   /[\u3040-\u30FF]/.test(val) || /[\uAC00-\uD7AF]/.test(val);
        }

        for (var s = 1; s <= 10; s++) {
            var sec = prefKeyBase + s;
            if (!tcd_hasPref(sec, "Label Text ID 2 # 1")) continue;
            for (var i = 1; i <= 16; i++) {
                if (names[i - 1] != "") continue; // 已有可读名称，保留首个
                if (!tcd_hasPref(sec, "Label Text ID 2 # " + i)) continue;
                var val = tcd_decodePrefLabel(tcd_getPref(sec, "Label Text ID 2 # " + i));
                if (tcd_isReadableLabel(val)) names[i - 1] = val;
            }
        }
        for (var f = 0; f < 16; f++) {
            if (names[f] == "") names[f] = fallback[f];
        }
        return names;
    }

    // 读取并注册设置（保存时自动写入 app.settings）
    // 直接写入控件值，不依赖 notify() 的切换行为（各版本 ScriptUI 行为不一致）
    function tcd_loadAndRegPref(prop, def) {
        var name = null;
        for (var child in prop.parent) {
            if (prop.parent[child] == prop) {
                name = child;
            }
        }
        if (name != null) {
            var value = def;
            if (app.settings.haveSetting(tcd_scriptName, name)) {
                try {
                    value = unescape(app.settings.getSetting(tcd_scriptName, name));
                } catch (exc) { }
            }
            if (prop instanceof Checkbox) {
                prop.value = (/^true$/i).test(value);
            } else if (prop instanceof RadioButton) {
                prop.value = (/^true$/i).test(value);
            } else if (prop instanceof EditText) {
                prop.text = value;
            } else if (prop instanceof DropDownList) {
                // 按**规范值**（qcKey，中文）找回同名项；英文界面下也认项上显示的文字，两边都试
                for (var i = 0; i < prop.items.length; i++) {
                    var itLoad = prop.items[i];
                    var keyLoad = (itLoad.qcKey != null) ? String(itLoad.qcKey) : itLoad.text;
                    if (keyLoad === value || itLoad.text === value) {
                        prop.selection = i;
                        break;
                    }
                }
            }
        }
        tcd_prefsToSave.push(prop);
        // 把默认值一起记在控件上 —— 「重置」按钮（optResetBtn）靠它把每个控件写回默认。
        // 挂在控件对象上而不是另开一张全局表：窗口是每次打开重建的，表会随重建越积越多，
        // 而控件自己的默认值生命周期天然与控件一致（旧控件随旧窗口一起没了）。
        try { prop.__qcDef = def; } catch (eDef) { }
    }

    // 把注册过的全部设置还原成默认值（「选项」窗口底部的重置按钮；确认弹窗在调用方）。
    // · 只写控件，不写 app.settings —— 落盘交给调用方的 tcd_savePrefs()，与关窗那条路一致；
    // · 控件可能属于已销毁的旧窗口（tcd_prefsToSave 里会留死引用），读/写抛异常即跳过，
    // 与 qc_capturePrefs() 同一套处理；
    // · 控件的默认值取自 tcd_loadAndRegPref() 记下的 __qcDef；没有它（老控件）就跳过，
    // 绝不猜一个默认值 —— 猜错会静默改掉用户的设置。
    // 返回 { done, skipped }：done = 真的写回默认值的控件数，skipped = 没写成/没默认值的控件数。
    function qc_resetPrefsToDefault() {
        var done = 0, skipped = 0;
        for (var i = 0; i < tcd_prefsToSave.length; i++) {
            var prop = tcd_prefsToSave[i];
            var def = null;
            try { def = prop.__qcDef; } catch (eGet) { skipped++; continue; }
            if (def == null) { skipped++; continue; }
            try {
                if (prop instanceof Checkbox || prop instanceof RadioButton) {
                    prop.value = (def === true || (/^true$/i).test(String(def)));
                } else if (prop instanceof EditText) {
                    prop.text = String(def);
                } else if (prop instanceof DropDownList) {
                    // 按**规范值**（qcKey，中文）找回同名项（与 tcd_loadAndRegPref 恢复时同一口径）；
                    // 找不到同名项就保持原状并计入 skipped —— 说明默认项没被加进下拉，
                    // 那是代码问题，不该让用户的选择被悄悄改成第 0 项。
                    var hit = -1;
                    for (var k = 0; k < prop.items.length; k++) {
                        var itDef = prop.items[k];
                        var keyDef = (itDef.qcKey != null) ? String(itDef.qcKey) : itDef.text;
                        if (keyDef === String(def) || itDef.text === String(def)) { hit = k; break; }
                    }
                    if (hit < 0) { skipped++; continue; }
                    prop.selection = hit;
                } else {
                    skipped++;
                    continue;
                }
            } catch (eSet) { skipped++; continue; }
            done++;
        }
        return { done: done, skipped: skipped };
    }

    // 根据当前复选框状态统一刷新所有联动控件的 Enable/Disable
    // （在用户点击时由 onClick 负责，载入预置后由本函数统一校正）
    function applyEnableStates(g) {
        g.dupGrp.advGrp.preSufGrp.preSufDrp.enabled = g.dupGrp.advGrp.preSufGrp.preSufChk.value;
        g.dupGrp.advGrp.preSufGrp.preSufTxt.enabled = g.dupGrp.advGrp.preSufGrp.preSufChk.value;
        g.dupGrp.advGrp.replGrp.replSrchTxt.enabled = g.dupGrp.advGrp.replGrp.replChk.value;
        g.dupGrp.advGrp.replGrp.replReplTxt.enabled = g.dupGrp.advGrp.replGrp.replChk.value;
        g.dupGrp.incGrp.incDrp.enabled = g.dupGrp.incGrp.incChk.value;
        g.dupGrp.incGrp.colDrp.enabled = g.dupGrp.incGrp.colChk.value;
        g.dupGrp.advGrp.incExcGrp.incExcDrp.enabled = g.dupGrp.advGrp.incExcGrp.incExcChk.value;
        g.dupGrp.advGrp.incExcGrp.incExcTxt.enabled = g.dupGrp.advGrp.incExcGrp.incExcChk.value;
        g.dupGrp.grpFldGrp.grpFldTxt.enabled = g.dupGrp.grpFldGrp.grpFldChk.value;
        g.dupGrp.advGrp.depGrp.depTxt.enabled = g.dupGrp.advGrp.depGrp.depChk.value;
        g.preGrp.nameGrp.preTxt.enabled = !g.preGrp.nameGrp.chkLayerName.value;
        g.unGrp.unNameGrp.unPrefixTxt.enabled = g.unGrp.unNameGrp.unPrefixChk.value;
    }

    // 「复制合成」面板里的「高级选项」折叠：勾上 advChk 才显示 advGrp。
    // 加（前缀后缀）/ 替换 / 排除 / 深度 / 表达式 / 素材 / 纯色 这些行不常用又各占一行，
    // 默认收起来给常用项让位。勾选状态与其它设置一样持久化，所以「重置」之后会回到收起。
    //
    // 关键：光切 visible **不回收布局占位**——隐藏之后容器高度一点不变，面板里会留下
    // 和折叠区一样大的一块空白（看着像「收起来了」，其实只是不画了）。真正管用的是把
    // maximumSize 的高度夹到 0：布局按夹后的尺寸算，容器高度归零、窗口跟着缩短；
    // 宽度给一个大值等于不夹。展开时把上限放开即可，来回切多少次都行。
    var QC_ADV_FOLD_MAX = 10000;
    function dup_applyAdv(g, dlg) {
        var show = false;
        try { show = (g.dupGrp.commonGrp.advChk.value === true); } catch (eRead) { }
        try {
            g.dupGrp.advGrp.maximumSize = show ? [QC_ADV_FOLD_MAX, QC_ADV_FOLD_MAX] : [QC_ADV_FOLD_MAX, 0];
            g.dupGrp.advGrp.visible = show;
        } catch (eSet) { }
        if (dlg != null) {
            try { dlg.layout.layout(true); } catch (eL1) { }
            try { dlg.layout.resize(); } catch (eL2) { }
        }
    }

    // 抓取当前控件的设置值（控件还活着时调用；不做任何写入）
    // 控件可能属于已销毁的重建窗口：读取抛异常即视为失效，跳过并从注册表剔除，
    // 避免下次重建后新旧控件重复累积。
    function qc_capturePrefs() {
        var out = [];
        var alive = [];
        for (var i = 0; i < tcd_prefsToSave.length; i++) {
            var prop = tcd_prefsToSave[i];
            var value = "";
            try {
                if (prop instanceof Checkbox || prop instanceof RadioButton) {
                    value = prop.value;
                } else if (prop instanceof EditText) {
                    value = prop.text;
                } else if (prop instanceof DropDownList && prop.selection) {
                    value = qc_drpKey(prop);   // 存**规范值**（中文）：英文界面下也不改变偏好格式
                }
            } catch (e) { continue; }
            var name = null;
            for (var child in prop.parent) {
                if (prop.parent[child] == prop) {
                    name = child;
                }
            }
            if (name != null) { out.push({ name: name, value: value }); }
            alive.push(prop);
        }
        tcd_prefsToSave = alive;
        return out;
    }

    // 真正写设置：只在值真的变了才写（关窗时的偏好写入越少越不容易扰动宿主窗口状态）
    function qc_writePrefs(list) {
        if (list == null) { return; }
        for (var i = 0; i < list.length; i++) {
            var encoded = escape(list[i].value);
            var same = false;
            try {
                same = app.settings.haveSetting(tcd_scriptName, list[i].name) &&
                    app.settings.getSetting(tcd_scriptName, list[i].name) === encoded;
            } catch (eCmp) { same = false; }
            if (!same) {
                try { app.settings.saveSetting(tcd_scriptName, list[i].name, encoded); } catch (eSet) { }
            }
        }
    }

    // 关窗后待写入的设置：窗口关掉之后（或下次打开之前）再落地，
    // 避免「在窗口关闭事件里写偏好 + 销毁窗口」叠在一起（AE 主窗口会闪一下）
    var qc_pendingPrefs = null;

    function qc_flushPendingPrefs() {
        if (qc_pendingPrefs == null) { return; }
        var list = qc_pendingPrefs;
        qc_pendingPrefs = null;
        qc_writePrefs(list);
    }

    function tcd_savePrefs() {
        qc_writePrefs(qc_capturePrefs());
    }

    // 项目选择保存/恢复
    function tcd_saveProjItmSel() {
        return app.project.selection.slice(0);
    }

    function tcd_loadProjItmSel(sel) {
        for (var i = 0; i < sel.length; i++) { sel[i].selected = true; }
    }

    function tcd_clearProjItmSel() {
        for (var i = 1; i <= app.project.numItems; i++) { app.project.item(i).selected = false; }
    }

    // ---------- 进度窗的三个 null 安全入口 ----------
    // 位置：必须待在**本作用域**（BPC_Main）。进度窗对象（ProgressDlg）在 buildUI 里，
    // 而 tcd_* 这一族（复制项目项 / 复制合成结构 / 更新表达式）在本作用域 —— 内层名字外层
    // 看不见，入口写在 buildUI 里，这里调用就是运行时 ReferenceError。
    // 入口只按「句柄 + 参数」操作窗口；buildUI 里的调用照常可见（外层对内层可见，反过来不行）。
    // 「宿主建不起进度窗」不会升级成「整个动作抛异常」：没有窗口时这些入口全是空操作。
    var qc_pluginCancelReq = null;   // 插件中止入口：面板建好后由 buildUI 登记（实现在闭包里）
    function qc_progUpdate(p, increment, statusTxt) {
        if (p != null) { try { p.update(increment, statusTxt); } catch (ePU) { } }
    }
    function qc_progSetTitle(p, titleTxt) {
        if (p != null) { try { p.setTitle(titleTxt); } catch (ePT) { } }
    }
    // 用户是否已请求取消（× / 手势），并顺手把「中止当前批」落实：
    // 回调里只留内存标记，真正写 cancel.flag 挪到这个普通上下文里做
    function qc_progCancelled(p) {
        if (p == null) { return false; }
        var yes = false;
        try { yes = (p.cancelled() === true); } catch (ePC) { yes = false; }
        if (yes === true) {
            try {
                if (Number($.global.__qcProgAbortWant) === 1) {
                    $.global.__qcProgAbortWant = 0;
                    if (qc_pluginCancelReq != null) { qc_pluginCancelReq(); }
                }
            } catch (eRC) { }
        }
        return yes;
    }

    // -- 复制项目项（素材/纯色，通过菜单命令 2080 = Duplicate）----------
    function tcd_duplicateProjItem(item) {
        var chk = tcd_checkPreviousFootage(item);
        var result = [];
        if (chk == null) {
            app.project.showWindow(true);
            var sel = tcd_saveProjItmSel();
            tcd_clearProjItmSel();

            var beforeIDs = [];
            for (var d = 1; d <= app.project.numItems; d++) {
                beforeIDs.push(app.project.item(d).id);
            }

            item.selected = true;
            app.executeCommand(2080); // Duplicate

            for (var d = 1; d <= app.project.numItems; d++) {
                var itm = app.project.item(d);
                var found = false;
                for (var i = 0; i < beforeIDs.length; i++) {
                    if (itm.id == beforeIDs[i]) { found = true; }
                }
                if (found == false) { result.push(itm); }
            }
            tcd_clearProjItmSel(); tcd_loadProjItmSel(sel);

            if (result.length > 0 && result[0] != null) {
                for (var r = 0; r < result.length; r++) {
                    result[r].name = tcd_uniqueItemName(tcd_changeName(item.name), result[r]);
                }
                if (qc_progCancelled(tcd_progDlg) !== true && BPC_PALETTE.grp.dupGrp.grpFldGrp.grpFldChk.value) {
                    result[0].parentFolder = tcd_duplicateFolderStructure(result[0].parentFolder);
                }
                var ftg = {};
                ftg.source = item;
                ftg.dest = result[0];
                previousFootage.push(ftg);
            }
        } else {
            result.push(chk);
        }

        if (result.length > 1) {
            return result;
        } else if (result.length == 1) {
            return result[0];
        } else { return null; };
    }

    // -- 名称/排除/补零 --------------------------------------------------
    function tcd_incExcFilter(name) {
        if (BPC_PALETTE.grp.dupGrp.advGrp.incExcGrp.incExcChk.value) {
            var preSufTypeB = qc_drpKey(BPC_PALETTE.grp.dupGrp.advGrp.incExcGrp.incExcDrp);
            var preSufTxt = BPC_PALETTE.grp.dupGrp.advGrp.incExcGrp.incExcTxt.text;
            if (preSufTypeB == "前缀") {
                if (name.startsWith(preSufTxt)) { return false; }
            } else if (preSufTypeB == "后缀") {
                if (name.endsWith(preSufTxt)) { return false; }
            } else if (preSufTypeB == "正则匹配") {
                var re = new RegExp(preSufTxt, "g");
                if (re.test(name)) { return false; }
            }
        }
        return true;
    }

    function tcd_changeName(name) {
        // 前缀/后缀
        if (BPC_PALETTE.grp.dupGrp.advGrp.preSufGrp.preSufChk.value) {
            var typ = qc_drpKey(BPC_PALETTE.grp.dupGrp.advGrp.preSufGrp.preSufDrp);
            var txt = BPC_PALETTE.grp.dupGrp.advGrp.preSufGrp.preSufTxt.text;
            if (typ == "前缀") {
                name = txt + name;
                if (parseFloat(app.version) < 9) name = name.substring(0, 29);
            } else if (typ == "后缀") {
                if (parseFloat(app.version) < 9) name = name.substring(0, 29 - txt.length);
                name = name + txt;
            }
        }

        // 搜索/替换
        if (BPC_PALETTE.grp.dupGrp.advGrp.replGrp.replChk.value) {
            var srchTxt = BPC_PALETTE.grp.dupGrp.advGrp.replGrp.replSrchTxt.text;
            var replTxt = BPC_PALETTE.grp.dupGrp.advGrp.replGrp.replReplTxt.text;
            var srchClean = srchTxt.replace(/[-[\]{}()*+?.\\^$|,#\:\s]/g, "\\$&");
            var srchTermRegex = new RegExp(srchClean, "gi");
            name = name.replace(srchTermRegex, replTxt);
            if (parseFloat(app.version) < 9) name = name.substring(0, 29);
        }

        // 递增数字（首个/末尾）
        if (BPC_PALETTE.grp.dupGrp.incGrp.incChk.value) {
            var incAt = qc_drpKey(BPC_PALETTE.grp.dupGrp.incGrp.incDrp);
            if (incAt == "首个") {
                name = name.replace(/(\d+)/,
                    function (match, c1) {
                        var num = ++c1 + tcd_copyNum;
                        return tcd_pad(num, match.length);
                    }
                );
            } else {
                name = name.replace(/(\d+)(?=\D*$)/g,
                    function (match, c1) {
                        var num = ++c1 + tcd_copyNum;
                        return tcd_pad(num, match.length);
                    }
                );
            }
            // 名称里本来没有数字时不在这里补号：统一交给 tcd_uniqueItemName——
            // 副本与原项同名必然重名，那里会把序号补上（「 2」「 3」…），只需一套逻辑。
        }
        return name;
    }

    // 项目内是否已有同名项（不区分大小写）；selfItem 自身不计入
    // 注：AE 每次取回的 Item 都是新包装，不能用 === 比较，故按 id 排除自己
    function tcd_nameUsed(name, selfItem) {
        var lower = String(name).toLowerCase();
        var selfId = null;
        if (selfItem != null) { try { selfId = selfItem.id; } catch (e) { selfId = null; } }
        for (var i = 1; i <= app.project.numItems; i++) {
            var it = null;
            try { it = app.project.item(i); } catch (e2) { continue; }
            if (it == null) { continue; }
            if (selfId != null) {
                var id = null;
                try { id = it.id; } catch (e3) { id = null; }
                if (id === selfId) { continue; }
            }
            var nm = null;
            try { nm = it.name; } catch (e4) { nm = null; }
            if (nm != null && String(nm).toLowerCase() === lower) { return true; }
        }
        return false;
    }

    // 保证「项目内不重名」：重名时把末尾数字往上加；名称没有数字则追加「 2」「 3」…
    // （复制出的项必须一眼能和原项区分开，这也是「自动重命名」的落点）
    function tcd_uniqueItemName(name, selfItem) {
        var cur = String(name);
        if (!tcd_nameUsed(cur, selfItem)) { return cur; }
        var m = /^(.*?)(\d+)$/.exec(cur);
        var base = m ? m[1] : cur + " ";
        var num = m ? parseInt(m[2], 10) : 1;
        var pad = m ? m[2].length : 1;
        for (var guard = 0; guard < 9999; guard++) {
            num++;
            var cand = base + tcd_pad(num, pad);
            if (!tcd_nameUsed(cand, selfItem)) { return cand; }
        }
        return cur;
    }

    function tcd_pad(num, size) {
        var s = num + "";
        while (s.length < size) s = "0" + s;
        return s;
    }

    // -- 标签颜色（复制用）------------------------------------------------
    // 「自动循环」：每份副本自动换一个颜色，副本之间、副本与原合成之间都能一眼区分。
    // 游标跨份数、跨多次复制、跨 AE 会话前进（存 app.settings），所以连续复制不会撞色。
    var QC_COLOR_AUTO = "自动循环";
    var qc_autoColorCursor = -1; // -1 = 尚未从设置里读取

    function qc_autoColorInit() {
        if (qc_autoColorCursor >= 0) { return; }
        qc_autoColorCursor = 0;
        try {
            if (app.settings.haveSetting(tcd_scriptName, "autoColorCursor")) {
                var v = parseInt(app.settings.getSetting(tcd_scriptName, "autoColorCursor"), 10);
                if (isFinite(v) && v >= 0) { qc_autoColorCursor = v % 16; }
            }
        } catch (e) { }
    }

    function qc_autoColorSave() {
        try { app.settings.saveSetting(tcd_scriptName, "autoColorCursor", String(qc_autoColorCursor)); } catch (e) { }
    }

    // 取下一个颜色索引（1-16）；avoid 里的颜色（源项正在用的）跳过，保证与源项不同色
    function qc_nextAutoColor(avoid) {
        qc_autoColorInit();
        for (var guard = 0; guard < 16; guard++) {
            var idx = (qc_autoColorCursor % 16) + 1;
            qc_autoColorCursor = (qc_autoColorCursor + 1) % 16;
            var used = false;
            for (var i = 0; avoid != null && i < avoid.length; i++) {
                if (avoid[i] === idx) { used = true; break; }
            }
            qc_autoColorSave();
            if (!used) { return idx; }
        }
        qc_autoColorSave();
        return 1;
    }

    // -- 重复检查 --------------------------------------------------------
    function tcd_checkPreviousComps(comp) {
        for (var i = 0; i < previousComps.length; i++) {
            if (previousComps[i].source.id == comp.id) { return previousComps[i].dest; }
        }
        return null;
    }

    function tcd_checkPreviousFolders(folder) {
        for (var i = 0; i < previousFolders.length; i++) {
            if (previousFolders[i].source != null && previousFolders[i].source.id == folder.id) { return previousFolders[i].dest; }
        }
        return null;
    }

    function tcd_checkPreviousFootage(footage) {
        for (var i = 0; i < previousFootage.length; i++) {
            if (previousFootage[i].source.id == footage.id) { return previousFootage[i].dest; }
        }
        return null;
    }

    // -- 复制合成结构（核心递归）----------------------------------------
    function tcd_duplicateCompStructure(comp, tcd_depth) {
        var newCompName = tcd_changeName(comp.name);
        var compResult = {};
        compResult.source = comp;
        var comp = comp.duplicate();
        // 名字必须唯一：重名时按末尾数字递增（副本与源合成一眼可区分）
        comp.name = tcd_uniqueItemName(newCompName, comp);
        compResult.dest = comp;
        previousComps.push(compResult);

        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            if (qc_progCancelled(tcd_progDlg) === true) { break; }
            qc_progUpdate(tcd_progDlg, 1, newCompName);

            if (layer instanceof AVLayer && layer.source != null && tcd_incExcFilter(layer.source.name)) {
                if (layer.source instanceof CompItem) {
                    if (tcd_maxDepth == -1 || tcd_depth < tcd_maxDepth) {
                        var check = tcd_checkPreviousComps(layer.source);
                        if (check != null) {
                            tcd_replaceSource(layer, check, tcd_fixExp);
                        } else {
                            var compResult2 = {};
                            compResult2.source = layer.source;
                            var newComp = tcd_duplicateCompStructure(layer.source, tcd_depth + 1);
                            tcd_replaceSource(layer, newComp, tcd_fixExp);
                            compResult2.dest = layer.source;
                            previousComps.push(compResult2);
                        }
                    }
                } else if (layer.source.mainSource instanceof FileSource) {
                    if (BPC_PALETTE.grp.dupGrp.advGrp.advChkRow.dupFtgChk.value) {
                        var newItem = tcd_duplicateProjItem(layer.source);
                        if (newItem != null) {
                            tcd_replaceSource(layer, newItem, tcd_fixExp);
                        }
                    }
                } else if (layer.source.mainSource instanceof SolidSource) {
                    if (BPC_PALETTE.grp.dupGrp.advGrp.advChkRow.dupSldChk.value) {
                        var newItem2 = tcd_duplicateProjItem(layer.source);
                        if (newItem2 != null) {
                            tcd_replaceSource(layer, newItem2, tcd_fixExp);
                        }
                    }
                }
            }
        }

        if (qc_progCancelled(tcd_progDlg) !== true && BPC_PALETTE.grp.dupGrp.grpFldGrp.grpFldChk.value) {
            comp.parentFolder = tcd_duplicateFolderStructure(comp.parentFolder);
        }

        return comp;
    }

    function tcd_replaceSource(layer, newItem, fixExp) {
        layer.replaceSource(newItem, fixExp);
    }

    // -- 复制文件夹结构 --------------------------------------------------
    function tcd_duplicateFolderStructure(folder) {
        // 根目录项（parentFolder 为 null）直接归入分组文件夹
        if (folder == null) {
            return (tcd_origParentFolder == null) ? tcd_parentFolder : null;
        }
        var check = tcd_checkPreviousFolders(folder);
        // 文件夹已复制过（或为根）时直接返回
        if (folder == tcd_origParentFolder) {
            return tcd_parentFolder;
        } else if (check == null) {
            var sourceID = folder.id;
            var newFolder = app.project.items.addFolder(tcd_changeName(folder.name));
            newFolder.name = tcd_uniqueItemName(newFolder.name, newFolder);
            var destID = newFolder.id;

            var fldr = {};
            fldr.source = folder;
            fldr.dest = newFolder;
            previousFolders.push(fldr);

            if (folder.parentFolder != null) {
                newFolder.parentFolder = tcd_duplicateFolderStructure(folder.parentFolder);
            }
            return newFolder;
        } else {
            return check;
        }
    }

    // -- 创建分组文件夹（复制模式）-------------------------------------
    function tcd_createGroupFolder(sampleItem) {
        var folderName = BPC_PALETTE.grp.dupGrp.grpFldGrp.grpFldTxt.text;
        if (tcd_copyNum > 0) {
            if (/\d+(?!.*\d)/.test(folderName) != true) { folderName = folderName + "0"; }
        }
        var num = /\d+(?!.*\d)/.exec(folderName);
        var numPadding = 1;
        if (num != null) {
            numPadding = num.toString().length;
        }
        folderName = folderName.replace(/\d+(?!.*\d)/, function (n) { return (tcd_pad((++n + tcd_copyNum - 1), numPadding)) });
        tcd_parentFolder = app.project.items.addFolder(folderName);
        tcd_parentFolder.name = tcd_uniqueItemName(tcd_parentFolder.name, tcd_parentFolder);

        var fldr = {};
        fldr.source = { id: '0', name: 'root' };
        fldr.dest = tcd_parentFolder;
        previousFolders.push(fldr);

        if (sampleItem.parentFolder && sampleItem.parentFolder.parentFolder) {
            tcd_parentFolder.parentFolder = sampleItem.parentFolder.parentFolder;
        } else if (sampleItem.parentFolder) {
            tcd_parentFolder.parentFolder = sampleItem.parentFolder;
        }

        var folder = {};
        folder.source = sampleItem.parentFolder;
        folder.dest = tcd_parentFolder;
        previousFolders.push(folder);
        tcd_origParentFolder = sampleItem.parentFolder;

        return tcd_parentFolder;
    }

    // -- 主复制入口 ------------------------------------------------------
    function tcd_duplicate(item) {
        if (item instanceof CompItem) {
            tcd_duplicateCompStructure(item, 0);
        } else {
            tcd_duplicateProjItem(item);
        }
        var result = {};
        result.comps = previousComps.slice(0);
        result.folders = previousFolders.slice(0);
        result.footage = previousFootage.slice(0);
        return result;
    }

    // -- 表达式更新 ------------------------------------------------------
    // 注：正则不带 /g，避免 lastIndex 造成的状态残留
    var exp_compCheckRegExp = new RegExp("comp\(\"*.\"\)");
    var exp_compLyrRegEx = /comp\(\"(.+?)\"\)\.layer\(\"(.+?)\"\)/g;
    var exp_thisCompLyrRegEx = /thisComp.layer\(\"(.+?)\"\)/;

    function tcd_updateExpressions(newComps) {
        var expErrors = [];
        for (var i = 0; i < newComps.length; i++) {
            if (qc_progCancelled(tcd_progDlg) === true) break;
            if (newComps[i] != null) {
                var myComp = newComps[i];
                for (var j = 1; j <= myComp.numLayers; j++) {
                    if (qc_progCancelled(tcd_progDlg) === true) break;
                    qc_progUpdate(tcd_progDlg, 1, "Comp: " + myComp.name + " - Layer: " + myComp.layer(j).name);
                    var errors = tcd_processExpressions(myComp.layer(j), myComp);
                    if (errors.length > 0) {
                        for (var e = 0; e < errors.length; e++) {
                            expErrors.push(errors[e]);
                        }
                    }
                }
            }
        }
        return expErrors;
    }

    function tcd_processExpressions(myLayer, myComp) {
        var errors = [];
        for (var j = 1; j <= myLayer.numProperties; j++) {
            var prop = myLayer.property(j);
            if (prop.isModified == false) { continue; }

            if (prop.numProperties != undefined && prop.numProperties > 0) {
                // 属性组：递归
                var err = tcd_processExpressions(prop, myComp);
                errors.push.apply(errors, err);
            }

            if (prop.canSetExpression && prop.expression != "") {
                var origExpression = prop.expression;
                if (prop.expressionEnabled && prop.expressionError == "") {
                    var changed = false;
                    var expression = origExpression;

                    // 修正 comp("**") 引用
                    if (exp_compCheckRegExp.test(expression)) {
                        for (var k = 0; k < previousComps.length; k++) {
                            var oldCompName = previousComps[k].source.name;
                            if (expression.indexOf("comp(\"" + oldCompName + "\")") != -1) {
                                var newCompName = previousComps[k].dest.name;
                                expression = expression.split("comp(\"" + oldCompName + "\")").join("comp(\"" + newCompName + "\")");
                            }
                        }
                    }

                    // 修正 thisComp.layer("**") / comp("**").layer("**") 引用（逐行处理）
                    var expLines = expression.split(/\r|\n/g);
                    var result = null;

                    for (var l = 0; l < expLines.length; l++) {
                        result = exp_thisCompLyrRegEx.exec(expLines[l]);
                        if (result != null) {
                            var sourceLayerName = result[1];
                            var sourceComp = null;
                            for (var c = 0; c < previousComps.length; c++) {
                                if (previousComps[c].dest == myComp) {
                                    sourceComp = previousComps[c].source;
                                }
                            }
                            if (sourceComp != null) {
                                expLines[l] = fixLyrExpr(expLines[l], sourceLayerName, sourceComp, myComp);
                            }
                        }

                        result = null;
                        exp_compLyrRegEx.lastIndex = 0;
                        while (result = exp_compLyrRegEx.exec(expLines[l])) {
                            var sourceComp2 = null;
                            var destComp = null;
                            for (var c2 = 0; c2 < previousComps.length; c2++) {
                                if (previousComps[c2].dest.name == result[1]) {
                                    destComp = previousComps[c2].dest;
                                    sourceComp2 = previousComps[c2].source;
                                }
                            }
                            var sourceLayerName2 = result[2];
                            if (sourceComp2 != null && destComp != null) {
                                expLines[l] = fixLyrExpr(expLines[l], sourceLayerName2, sourceComp2, destComp);
                            }
                        }
                    }

                    expression = expLines.join("\r");

                    if (expression === origExpression) {
                        continue;
                    }

                    try {
                        myLayer.property(j).expression = expression;
                    } catch (err) {
                        errors.push(err.toString().replace("\r\r", "\n"));
                    }
                    tcd_expFixCount++;
                }
            }
        }
        return errors;
    }

    function fixLyrExpr(expression, layerName, sourceComp, destComp) {
        // 根据源/目标合成的图层对应关系，更新表达式中的图层名引用
        var lyrNum = null;
        for (var l = 1; l <= sourceComp.numLayers; l++) {
            if (sourceComp.layer(l).name === layerName) {
                lyrNum = sourceComp.layer(l).index;
            }
        }
        var newLyrName = null;
        if (lyrNum != null) {
            newLyrName = destComp.layer(lyrNum).name;
        }
        if (newLyrName != null) {
            expression = expression.replace("layer\(\"" + layerName + "\"\)", "layer\(\"" + newLyrName + "\"\)");
        }
        return expression;
    }

    // UI
    function buildUI(thisObj) {
        if (thisObj instanceof Panel) {
            var myPal = thisObj;
        } else {
            var myPal = new Window("palette", tcd_scriptName + " v" + tcd_version, undefined, { resizeable: true });
        }

        if (myPal != null) {
            // 面板里**不再渲染**「脚本名 + 版本号」这种标题：停靠面板里那行字白占一行高度，
            // 版本号改在「选项」二级窗口的标题栏里显示（见 createOptDlg）。
            // 浮动窗口（脚本直接运行、没有停靠）的标题栏仍带版本号 —— 那是窗口自己的标题，
            // 不属于面板内容。
            // ================= 主面板：只放按钮，设置项移到弹出对话框 =================
            // 参考 AE 自带 FX Console 面板：主面板极小，详细设置另开窗口。
            var res =
                "group { \
                    orientation: 'column', \
                    alignment: ['fill', 'fill'], \
                    alignChildren: ['fill','top'], \
                    spacing: 6, \
                    margins: 8, \
                    mainRow3: Panel { \
                        orientation: 'row', \
                        alignment: ['fill','top'], \
                        alignChildren: ['fill','top'], \
                        text: '裁剪合成', \
                        spacing: 4, \
                        margins: 6, \
                        acOneBtn: Button {text:'单帧', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[40,22], helpTip:'按当前帧裁剪。Ctrl 点击同时裁剪所有子合成'}, \
                        acFullBtn: Button {text:'全片', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[40,22], helpTip:'按全片内容裁剪。Ctrl 点击同时裁剪所有子合成'}, \
                        acMaskBtn: Button {text:'蒙版', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[40,22], helpTip:'按选中图层的某个遮罩范围裁；一次 1 个图层'}, \
                    }, \
                    mainRow1: Group { \
                        orientation: 'row', \
                        alignment: ['fill','top'], \
                        preBtn: Button {text:'创建合成', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[70,22], helpTip:'为选中图层创建预合成，按住Ctrl合并创建合成、按住Shift创建后单帧裁剪、按住Alt创建后全片裁剪'}, \
                        unBtn: Button {text:'解除合成', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[70,22], helpTip:'把选中的预合成图层拆回当前合成；一次 1 个图层'}, \
                        dupBtn: Button {text:'复制合成', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[70,22], helpTip:'完整复制合成层级（含子合成）；按住 Ctrl 打开复制选项；目标取时间轴选中图层，其次项目面板选中项'}, \
                    }, \
                    mainRow2: Group { \
                        orientation: 'row', \
                        alignment: ['fill','top'], \
                        csBtn: Button {text:'修改合成', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[70,22], helpTip:'批量修改选中合成的时长 / 帧率 / 尺寸'}, \
                        matchBtn: Button {text:'匹配时长', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[70,22], helpTip:'将选中图层的时长匹配到当前时间头；勾选「包含嵌套图层」时才连子合成；按住 Ctrl 则匹配到合成末端'}, \
                        bakeBtn: Button {text:'逐帧烘焙', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[70,22], helpTip:'以选中关键帧首尾为范围，逐帧烘焙这些属性；带表达式的属性会采样结果并关闭表达式'}, \
                        acQuickBtn: Button {text:'快速放大', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[70,22], helpTip:'按时间轴选中的合成图层放大（没有选中时按当前合成）；像素数在「选项 · 裁剪合成」里设，默认 100'}, \
                    }, \
                    mainRow4: Group { \
                        orientation: 'row', \
                        alignment: ['fill','top'], \
                        optBtn: Button {text:'选项', alignment:['fill','center'], preferredSize:[86,24], minimumSize:[70,22], helpTip:'裁剪合成、创建合成、解除合成、复制合成、匹配时长的全部选项'}, \
                    } \
                }";
            myPal.grp = myPal.add(res);

            // 语言：资源串写的是中文；英文界面下把整棵树的文案刷一遍（切换时也走这里）
            qc_langize(myPal);
            // 「创建合成」的提示语按存着的方式定一次（逐个 / 合并两种文案见翻译表）
            pre_tipUpdate(pre_savedMerge());

            // ---------- 主面板自适应：窗口或停靠面板被拖到任意大小都能看见、点到按钮 ----------
            // 两种排版：宽 → 四行横排（默认）；窄 → 竖排，一行一个按钮、按钮撑满整行。
            // 裁剪合成那一组按钮（单帧/全片/蒙版）**单独成组**：
            // 宽度够就三个并排、太窄才在组内竖排——阈值比上面那几行低（两字按钮只需
            // ~40px，四个字的要 ~70px），所以面板半宽时这一组仍是一排。
            // 关键点（避免拖拽时闪烁/窗口跳动）：
            // · 拖动过程中只做轻量 layout.resize()，**不做**深层重排，也不切换排版；
            // · 拖完（onResize）才按尺寸决定排版，且**只在排版真的变化时**才重排一次；
            // · 换排版时**重排只落在内容上、不碰窗口尺寸**（见 qc_applyMainLayout）；
            // · 排版**只看宽度**：窄就是竖排，高度怎么变都不翻回横排（见 qc_mainLayoutMode）；
            // · 窗口最小高度按**当前排版量出来的自然高度**设（见 qc_applyMainLayout），
            //   所以下方那条空白一定压得掉，而压到内容高度就停住 —— 不会把按钮切掉。
            var QC_MAIN_MIN_W = 320; // 一行按钮横排要放 4 个 70 宽按钮（修改合成/匹配时长/逐帧烘焙/快速放大）+ 间距 + 边距；窄于此改竖排
            var QC_MAIN_CROP_MIN_W = 150; // 三个裁剪按钮并排的门槛：3×~40 + 间距 + 面板框内缩 + 外边距
            var QC_MAIN_MIN_W_FLOOR = 132; // 浮动窗口最小宽度：竖排时按钮仍有 86 宽
            var QC_MAIN_MIN_H_FLOOR = 140; // 量不到内容高度时的兜底最小高度：够放横排几行，又比旧值小得多（不卡住窗口）
            var QC_MAIN_MIN_H_SLACK = 6; // 量到的内容高度上再加一点余量：宁可多 6px，也别把最后一行切掉

            // 排版只看**宽度**。
            // 为什么不再看高度：竖排（一行一个按钮）要 ~300px，横排只要 ~150px；以前写成
            // 「窄 且 够高 才竖排」，于是用户把窗口/停靠面板压低到 300 以下时排版会**自己跳回横排** ——
            // 竖排下方那条空白永远压不掉（一压过头就变两行，内容更矮、空白更大）。窄就是竖排，
            // 高度交给「最小高度 = 量到的内容高度」去兜（压不动的地方正是内容该有的高度，不多留空白）。
            function qc_mainLayoutMode(w) {
                if (!(w > 0)) { return "row"; }
                return (w < QC_MAIN_MIN_W) ? "column" : "row";
            }

            // 三件套自己的判据：只看宽度（太窄才竖排），不看高度——
            // 面板矮的时候它顶多被压缩，不该因为高度就散成三行
            function qc_cropLayoutMode(w) {
                if (!(w > 0)) { return "row"; }
                return (w < QC_MAIN_CROP_MIN_W) ? "column" : "row";
            }

            var qc_inMainLayout = false;
            var qc_mainLastMode = "";
            var qc_cropLastMode = "";

            function qc_applyMainLayout(force) {
                if (qc_inMainLayout) { return; } // 防重入：layout 期间可能再触发 resize
                qc_inMainLayout = true;
                try {
                    var w = qc_dimW(myPal.size), h = qc_dimH(myPal.size);
                    // 尺寸无效（最小化 / 关闭 / 首帧）时什么都不做：不改排版、不重排
                    if (!(w > 0) || !(h > 0)) { qc_inMainLayout = false; return; }
                    var mode = qc_mainLayoutMode(w);
                    var cropMode = qc_cropLayoutMode(w);
                    // 排版没变就什么都不做：拖拽时不会反复重排，也就不会闪
                    if (force === true || mode !== qc_mainLastMode || cropMode !== qc_cropLastMode) {
                        qc_mainLastMode = mode;
                        qc_cropLastMode = cropMode;
                        try {
                            myPal.grp.mainRow1.orientation = mode;
                            myPal.grp.mainRow2.orientation = mode;
                            myPal.grp.mainRow3.orientation = cropMode;
                            myPal.grp.mainRow4.orientation = mode;
                        } catch (e2) { }
                        // 换排版的深层重排只做在**内容组**上，绝不落在窗口上：
                        // 窗口级 myPal.layout.layout(true) 会把窗口缩回「内容的首选尺寸」再等宿主挪回来，
                        // 用户看到的就是「闪回初始窗口大小一下，然后又恢复」——写回尺寸、钉住上下限
                        // 都只是跟这一下抢时间（钉 maximumSize 还会在脚本被打断时把窗口卡在当时的尺寸上）。
                        // 现在两步：① 内容组深层重排 → 按钮真的按新排版重新排列；
                        // ② 轻量 myPal.layout.resize() → 让窗口把内容按**当前**尺寸摆一遍（修正组尺寸/控件宽度）。
                        // 两步都不改变窗口尺寸，也就不存在那一帧。
                        try { myPal.grp.layout.layout(true); } catch (e3) { }
                        try { myPal.layout.resize(); } catch (e3b) { }
                        // 换过排版就把最小高度按**新排版量出来的内容高度**重设：
                        // 竖排要 ~300px、横排只要 ~120px，写死一个值总有一边不对 ——
                        // 写大了：竖排下方永远留一条压不掉的空白；
                        // 写小了：横排没事、竖排把最后一行按钮切掉。
                        // 量不到（宿主不给 preferredSize）时退回兜底值，至少不崩。
                        // 且不超过窗口当前高度：设下限本身也会把窗口顶大，同样是跳尺寸。
                        if (!(thisObj instanceof Panel)) {
                            try {
                                var need = QC_MAIN_MIN_H_FLOOR;
                                var ps = myPal.grp.preferredSize;
                                if (ps != null && qc_dimH(ps) > 0) { need = qc_dimH(ps) + QC_MAIN_MIN_H_SLACK; }
                                if (need > h) { need = h; }
                                myPal.minimumSize = [QC_MAIN_MIN_W_FLOOR, need];
                            } catch (eMin) { }
                        }
                    }
                } catch (e4) { }
                qc_inMainLayout = false;
            }

            // ---------- 选项对话框：预合成 + 解除预合成 + 复制 ----------
            // 布局约定：每行开头用等宽小标签或等宽空白占位（LBL_W），让各行的控件成列对齐；
            // 文案只用最短的说法，不用括号（细节一律放 helpTip）。
            var LBL_W = 46;
            var optRes =
                "group { \
                    orientation: 'column', \
                    alignment: ['fill','fill'], \
                    alignChildren: ['fill','top'], \
                    spacing: 8, \
                    margins: 10, \
                    acGrp: Panel { \
                        alignment: ['fill','top'], \
                        alignChildren: ['fill','top'], \
                        text:'裁剪合成', \
                        acOptGrp1: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            acPadChk: Checkbox {text:'边距', alignment:['left','center'], helpTip:'裁剪后内容四周保留的空白像素数'}, \
                            acPadTxt: EditText {text:'10', alignment:['left','center'], preferredSize:[44,20], helpTip:'边距像素数，0-2000'}, \
                            acExpChk: Checkbox {text:'扩展', alignment:['left','center'], helpTip:'先把画幅外 N 像素内的内容也纳入范围；画幅外没内容时与不勾选一样'}, \
                            acExpTxt: EditText {text:'0', alignment:['left','center'], preferredSize:[44,20], helpTip:'扩展像素数，0-2000'}, \
                        }, \
                        acQuickGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            acQuickLbl: StaticText {text:'快速放大', alignment:['left','center'], helpTip:'把画幅四周各向外扩展「快速放大」按钮每次使用的像素数'}, \
                            acQuickTxt: EditText {text:'100', alignment:['left','center'], preferredSize:[44,20], helpTip:'快速放大像素数，0-2000'}, \
                            acQuickUnit: StaticText {text:'像素', alignment:['left','center']}, \
                        }, \
                        acOptGrp3: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            acIncMaskChk: Checkbox {text:'包含遮罩', alignment:['left','center'], helpTip:'算内容边界时是否计入遮罩'}, \
                            acDelMaskChk: Checkbox {text:'裁完删除遮罩', alignment:['left','center'], helpTip:'蒙版裁剪完成后删除所用遮罩'}, \
                        }, \
                        acOptGrp5: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            acCoarseLbl: StaticText {text:'扫描精度', alignment:['left','center'], helpTip:'全片裁切用的扫描分辨率'}, \
                            acCoarseDrp: DropDownList {alignment:['left','center'], preferredSize:[136,20], helpTip:'扫描用的分辨率：1 最精确也最慢，1/8 最快。内容不会被裁掉，只是边界可能多留一点'}, \
                        }, \
                        acOptGrp4: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            acSyncChk: Checkbox {text:'同步嵌套引用', alignment:['left','center'], helpTip:'被裁合成被别的合成引用时，同步引用图层的锚点与遮罩，让父合成画面不位移'}, \
                            acAnchorChk: Checkbox {text:'锚点居中', alignment:['left','center'], helpTip:'裁剪完成后，把引用被裁合成的那个合成图层的锚点居中（画面不动）；右边选口径'}, \
                            acAnchorDrp: DropDownList {alignment:['left','center'], preferredSize:[112,20], helpTip:'图层内容中心 = 它引用的那个合成的新尺寸中心；合成中心 = 父合成画幅中心'}, \
                        }, \
                    }, \
                    preGrp: Panel { \
                        alignment: ['fill','top'], \
                        alignChildren: ['fill','top'], \
                        text:'创建合成', \
                        nameGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            preSp1: StaticText {text:'名称', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            preTxt: EditText {alignment:['fill','center'], preferredSize:[110,20]}, \
                            chkLayerName: Checkbox {text:'跟随图层名', alignment:['left','center'], helpTip:'用原图层名命名预合成；重名时自动加 _1、_2…'}, \
                        }, \
                        modeGrp2: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            modeLbl: StaticText {text:'方式', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            rbEach: RadioButton {text:'逐个', alignment:['left','center'], helpTip:'每个选中图层单独生成一个预合成'}, \
                            rbMerge: RadioButton {text:'合并', alignment:['left','center'], helpTip:'所有选中图层合并进一个预合成'}, \
                            chkTrim: Checkbox {text:'时长匹配图层', alignment:['left','center'], helpTip:'预合成时长＝所选图层跨度，并保持原时间位置'}, \
                        }, \
                    }, \
                    unGrp: Panel { \
                        alignment: ['fill','top'], \
                        alignChildren: ['fill','top'], \
                        text:'解除合成', \
                        unAttrGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            unXformLbl: StaticText {text:'变换', alignment:['left','center'], preferredSize:[" + LBL_W + ",20], helpTip:'预合成图层自身的变换如何处理'}, \
                            unXformDrp: DropDownList {alignment:['left','center'], preferredSize:[104,20], helpTip:'烘焙到图层＝合并进每个提取图层；控制空层＝新建空层承载；丢弃＝不保留'}, \
                            unAttrLbl: StaticText {text:'效果/遮罩', alignment:['left','center']}, \
                            unAttrDrp: DropDownList {alignment:['left','center'], preferredSize:[92,20], helpTip:'复制到子图层＝效果与遮罩逐个复制到每个提取图层；丢弃＝不保留'}, \
                        }, \
                        unNameGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            unNameLbl: StaticText {text:'命名', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            unPrependChk: Checkbox {text:'加预合成名', alignment:['left','center'], helpTip:'提取出的图层名前加「预合成图层名_」'}, \
                            unPrefixChk: Checkbox {text:'前缀', alignment:['left','center'], helpTip:'提取出的图层名再加自定义前缀'}, \
                            unPrefixTxt: EditText {alignment:['fill','center'], preferredSize:[110,20], helpTip:'图层名前缀'}, \
                        }, \
                        unOptGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            unSp1: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            unKeepChk: Checkbox {text:'保留预合成图层', alignment:['left','center'], helpTip:'提取后不删除原预合成图层，画面叠加便于对比'}, \
                            unDelChk: Checkbox {text:'删除源合成', alignment:['left','center'], helpTip:'解除后删除不再被任何合成与渲染队列引用的源合成'}, \
                        }, \
                    }, \
                    dupGrp: Panel { \
                        alignment: ['fill','top'], \
                        alignChildren: ['fill','top'], \
                        text:'复制合成', \
                        incGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            dupSp3: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            incChk: Checkbox {text:'递增', alignment:['left','center'], helpTip:'自动递增名称中的数字；名称里没有数字时自动加序号'}, \
                            incDrp: DropDownList {alignment:['left','center'], preferredSize:[64,20], helpTip:'递增首个或末尾数字'}, \
                            colChk: Checkbox {text:'颜色', alignment:['left','center'], helpTip:'给复制项设标签颜色，默认自动循环换色'}, \
                            colDrp: DropDownList {alignment:['fill','center'], preferredSize:[90,20], helpTip:'自动循环＝每份副本自动换色；也可固定选一个颜色'}, \
                        }, \
                        grpFldGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            dupSp4: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            grpFldChk: Checkbox {text:'文件夹', alignment:['left','center'], helpTip:'把复制项归入指定名称的新文件夹'}, \
                            grpFldTxt: EditText {alignment:['fill','center'], preferredSize:[140,20]}, \
                        }, \
                        commonGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            copySp: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            copyLbl: StaticText {text:'份数', alignment:['left','center'], helpTip:'复制几份（只作用于「复制合成」，不影响「创建合成」）'}, \
                            copyTxt: EditText {text:'1', alignment:['left','center'], preferredSize:[40,20], helpTip:'复制几份，不小于 1 的整数（只作用于「复制合成」）'}, \
                            selDupChk: Checkbox {text:'选中副本', alignment:['left','center'], helpTip:'复制完成后选中新的顶级副本'}, \
                            advChk: Checkbox {text:'高级选项', alignment:['left','center'], helpTip:'展开加 / 替换 / 排除 / 深度 / 表达式 / 素材 / 纯色（不常用，默认收起）'}, \
                        }, \
                        advGrp: Group { \
                            orientation: 'column', \
                            alignment: ['fill','top'], \
                            alignChildren: ['fill','top'], \
                            preSufGrp: Group { \
                                orientation: 'row', \
                                alignment: ['fill','top'], \
                                dupSp1: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                                preSufChk: Checkbox {text:'加', alignment:['left','center'], helpTip:'给复制项名称加前缀或后缀'}, \
                                preSufDrp: DropDownList {alignment:['left','center'], preferredSize:[64,20]}, \
                                preSufTxt: EditText {alignment:['fill','center'], preferredSize:[110,20]}, \
                            }, \
                            replGrp: Group { \
                                orientation: 'row', \
                                alignment: ['fill','top'], \
                                dupSp2: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                                replChk: Checkbox {text:'替换', alignment:['left','center'], helpTip:'在名称中查找并替换，不区分大小写'}, \
                                replSrchTxt: EditText {alignment:['left','center'], preferredSize:[90,20], helpTip:'查找'}, \
                                replArrow: StaticText {text:'→', alignment:['left','center']}, \
                                replReplTxt: EditText {alignment:['fill','center'], preferredSize:[90,20], helpTip:'替换为'}, \
                            }, \
                            incExcGrp: Group { \
                                orientation: 'row', \
                                alignment: ['fill','top'], \
                                dupSp5: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                                incExcChk: Checkbox {text:'排除', alignment:['left','center'], helpTip:'排除名称含指定前缀/后缀/正则的项'}, \
                                incExcDrp: DropDownList {alignment:['left','center'], preferredSize:[80,20]}, \
                                incExcTxt: EditText {alignment:['fill','center'], preferredSize:[90,20]}, \
                            }, \
                            depGrp: Group { \
                                orientation: 'row', \
                                alignment: ['fill','top'], \
                                depSp: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                                depChk: Checkbox {text:'深度', alignment:['left','center'], helpTip:'复制过程最多深入多少层'}, \
                                depTxt: EditText {alignment:['left','center'], text:'1', preferredSize:[40,20]}, \
                            }, \
                            advChkRow: Group { \
                                orientation: 'row', \
                                alignment: ['fill','top'], \
                                advRowSp: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                                expChk: Checkbox {text:'表达式', alignment:['left','center'], helpTip:'因复制导致的合成名变化会同步更新表达式引用'}, \
                                dupFtgChk: Checkbox {text:'素材', alignment:['left','center'], helpTip:'复制素材引用，不复制硬盘文件'}, \
                                dupSldChk: Checkbox {text:'纯色', alignment:['left','center'], helpTip:'复制合成中用到的纯色'}, \
                            }, \
                        }, \
                    }, \
                    mcGrp: Panel { \
                        alignment: ['fill','top'], \
                        alignChildren: ['fill','top'], \
                        text:'匹配时长', \
                        mcSrcGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            mcSp1: StaticText {text:'来源', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            mcSrcDrp: DropDownList {alignment:['left','center'], preferredSize:[88,20], helpTip:'目标时长取自哪里；「当前时间」＝指示器位置 + 1 帧'}, \
                            mcCusLbl: StaticText {text:'自定义', alignment:['left','center']}, \
                            mcCusTxt: EditText {text:'00:00:00:00', alignment:['left','center'], preferredSize:[96,20], helpTip:'时:分:秒:帧；来源选「自定义」时用它'}, \
                        }, \
                        mcOptGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            mcSp2: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            mcNestedChk: Checkbox {text:'包含嵌套图层', alignment:['left','center'], helpTip:'勾选后连子合成里的图层一起改（含其时长）；不勾只改当前这个合成'}, \
                            mcLockedChk: Checkbox {text:'包含锁定图层', alignment:['left','center'], helpTip:'锁定图层默认跳过'}, \
                            mcFitLbl: StaticText {text:'嵌套缩放', alignment:['left','center']}, \
                            mcFitDrp: DropDownList {alignment:['left','center'], preferredSize:[88,20], helpTip:'把嵌套预合成图层缩放成适合当前合成'}, \
                        }, \
                    }, \
                    bkGrp: Panel { \
                        alignment: ['fill','top'], \
                        alignChildren: ['fill','top'], \
                        text:'逐帧烘焙', \
                        bkOptGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            bkSp: StaticText {text:'', alignment:['left','center'], preferredSize:[" + LBL_W + ",20]}, \
                            bkScopeChk: Checkbox {text:'按属性范围', alignment:['left','center'], helpTip:'勾选：每个属性按自己全部关键帧的首尾烘焙；不勾：统一按全部选中关键帧的首尾'}, \
                            bkDedupChk: Checkbox {text:'清理重复', alignment:['left','center'], helpTip:'连续相同值的多余关键帧只留必要端点：开头留最后一个、中间留首尾、结尾留第一个'}, \
                        }, \
                    }, \
                    dupRunGrp: Group { \
                        orientation: 'row', \
                        alignment: ['fill','top'], \
                        dupRunFill: StaticText {text:'', alignment:['fill','center']}, \
                        dupRunBtn: Button {text:'复制', alignment:['right','center'], preferredSize:[88,24], minimumSize:[58,22], helpTip:'按当前设置执行复制（等同主面板的「复制合成」）'}, \
                    }, \
                    shareGrp: Group { \
                        orientation: 'row', \
                        alignment: ['fill','top'], \
                        optLangBtn: Button {text:'EN', alignment:['left','center'], minimumSize:[46,22], helpTip:'切换界面语言（中文 / English）'}, \
                        shareFill: StaticText {text:'', alignment:['fill','center']}, \
                        optResetBtn: Button {text:'重置', alignment:['right','center'], minimumSize:[58,22], helpTip:'把本窗口里的全部设置还原成默认值（点击后会先弹窗确认）'}, \
                        optCloseBtn: Button {text:'关闭', alignment:['right','center'], minimumSize:[58,22]}, \
                    } \
                }";
            // ---------- 提示框：自绘深色小窗（宿主 alert 又大又亮，与 AE 深色主题不搭） ----------
            // · 尺寸紧凑：文本按「半角宽」自动折行（中文算 2 个单位），窗口随内容自适应，宽度可控
            // · 深色配色：面板底 #292929 级别的深灰、文字浅灰，贴近 AE 深色主题
            // · 自绘失败（ScriptUI 版本差异等）自动回退宿主 alert，提示永不丢失
            // · 每次提示都记入 qc_alertLog / myPal.qcAlertLog（成功静默策略下也能自检）
            var qc_alertLog = [];
            var QC_ALERT_LINE_UNITS = 56; // 单行最大半角宽度（≈ 28 个汉字或 56 个半角字符）
            var QC_PUNCT_OPEN = "（【《「『“‘([{"; // 行首禁则：不能留在行尾
            var QC_PUNCT_TAIL = "。，、；：！？）】》」』”’%!?,.;:)]}"; // 行尾禁则：宁可轻微超宽也不单独成行

            // 单个字符的半角宽度：全角（中文等）算 2，半角算 1
            function qc_charWidth(ch) { return (ch.charCodeAt(0) > 0x2E80) ? 2 : 1; }

            // 按「半角字符宽」折行：保留原有换行，并做简单的标点避头尾
            function qc_wrapText(msg, maxUnits) {
                var limit = (typeof maxUnits === "number" && maxUnits > 8) ? maxUnits : QC_ALERT_LINE_UNITS;
                var src = String(msg).replace(/\r\n?/g, "\n").split("\n");
                var out = [];
                for (var li = 0; li < src.length; li++) {
                    var line = src[li], cur = "", units = 0;
                    for (var ci = 0; ci < line.length; ci++) {
                        var ch = line.charAt(ci);
                        var w = qc_charWidth(ch);
                        if (units + w > limit && cur !== "") {
                            var lastCh = cur.charAt(cur.length - 1);
                            if (QC_PUNCT_OPEN.indexOf(lastCh) >= 0) {
                                // 行尾是开括号 → 挪到下一行开头
                                var head = cur.substring(0, cur.length - 1);
                                if (head !== "") { out.push(head); }
                                cur = lastCh;
                                units = qc_charWidth(lastCh);
                            } else if (QC_PUNCT_TAIL.indexOf(ch) >= 0 && units + w <= limit + 2) {
                                // 收尾标点允许轻微超宽（悬挂标点），避免「。」这类单独占一行
                                cur += ch;
                                out.push(cur);
                                cur = "";
                                units = 0;
                                continue;
                            } else {
                                out.push(cur);
                                cur = "";
                                units = 0;
                            }
                        }
                        cur += ch; units += w;
                    }
                    // 折行可能把最后一段整段推走（悬挂标点）：此时 cur 为空，不再补一个空行；
                    // 但源文本本身的空行要保留
                    if (cur !== "" || line === "") { out.push(cur); }
                }
                return out.join("\n");
            }

            // 深色紧凑提示框；抛异常即表示自绘不可用（由 qc_alert 回退宿主 alert）
            function qc_showAlert(msg) {
                var text = qc_wrapText(msg);
                var win = new Window("dialog", tcd_scriptName);
                win.orientation = "column";
                win.alignChildren = ["fill", "top"];
                win.margins = 0;
                win.spacing = 0;

                // 用 panel 承载深色底：Windows/macOS 下 Panel 的 backgroundColor 都可靠
                var panel = win.add("panel", undefined, undefined);
                panel.alignment = ["fill", "fill"];
                panel.orientation = "column";
                panel.alignChildren = ["fill", "top"];
                panel.margins = 14;
                panel.spacing = 12;
                try {
                    panel.graphics.backgroundColor = panel.graphics.newBrush(
                        panel.graphics.BrushType.SOLID_COLOR, [0.16, 0.16, 0.16, 1]);
                } catch (eBg) { }

                var txt = panel.add("statictext", undefined, text, { multiline: true });
                txt.alignment = ["fill", "top"];
                try {
                    txt.graphics.foregroundColor = txt.graphics.newPen(
                        txt.graphics.PenType.SOLID_COLOR, [0.86, 0.86, 0.86, 1], 1);
                } catch (eFg) { }

                var row = panel.add("group");
                row.alignment = ["fill", "top"];
                row.alignChildren = ["right", "center"];
                var okBtn = row.add("button", undefined, qcT("确定"));
                try { okBtn.preferredSize = [76, 24]; } catch (eSz) { }
                okBtn.onClick = function () { try { win.close(); } catch (eCl) { } };
                try { win.defaultElement = okBtn; win.cancelElement = okBtn; } catch (eDef) { }

                try { win.layout.layout(true); } catch (eLay) { }
                try { win.center(); } catch (eCen) { }
                win.show();
                return true;
            }

            // 统一提示入口：记录 → 自绘深色小窗 → （失败才）宿主 alert
            function qc_alert(msg) {
                var text = String(msg);
                try { qc_alertLog.push(text); myPal.qcAlertLog = qc_alertLog; } catch (eLog) { }
                var shown = false;
                try { shown = qc_showAlert(text); } catch (eShow) { shown = false; }
                if (!shown) { alert(text); }
            }

            // ---------- 确认框----------
            // 与 qc_showAlert 同一套深色外观，但有两个按钮，返回 true = 用户确认。
            // · **默认焦点与 Esc 都落在「取消」**：调用方拿它确认的都是不可逆的用户设置改动
            // （目前是「重置」），不该一个回车就执行；
            // · 点 × 关闭 ＝ 取消（onClose 里补 ans=false，不让它变成 undefined 被当成确认）；
            // · 自绘失败（ScriptUI 版本差异等）回退宿主 confirm()，同步返回布尔值，行为一致 ——
            // 确认框绝不能因为画不出来就静默返回 true 把用户的设置清掉。
            function qc_confirm(msg, okText, cancelText) {
                var text = qc_wrapText(msg);
                var okLabel = (okText != null && okText !== "") ? String(okText) : qcT("确定");
                var noLabel = (cancelText != null && cancelText !== "") ? String(cancelText) : qcT("取消");
                try {
                    var ans = null;
                    var win = new Window("dialog", tcd_scriptName);
                    win.orientation = "column";
                    win.alignChildren = ["fill", "top"];
                    win.margins = 0;
                    win.spacing = 0;

                    var panel = win.add("panel", undefined, undefined);
                    panel.alignment = ["fill", "fill"];
                    panel.orientation = "column";
                    panel.alignChildren = ["fill", "top"];
                    panel.margins = 14;
                    panel.spacing = 12;
                    try {
                        panel.graphics.backgroundColor = panel.graphics.newBrush(
                            panel.graphics.BrushType.SOLID_COLOR, [0.16, 0.16, 0.16, 1]);
                    } catch (eBg) { }

                    var txt = panel.add("statictext", undefined, text, { multiline: true });
                    txt.alignment = ["fill", "top"];
                    try {
                        txt.graphics.foregroundColor = txt.graphics.newPen(
                            txt.graphics.PenType.SOLID_COLOR, [0.86, 0.86, 0.86, 1], 1);
                    } catch (eFg) { }

                    var row = panel.add("group");
                    row.alignment = ["fill", "top"];
                    // 两个按钮**在窗口内居中**（row 横向撑满 panel，靠 alignChildren 摆到中间）。
                    // 与 qc_showAlert 的单按钮不同：这里 row 横向撑满 panel，靠 alignChildren 把
                    // 「确定」「取消」摆到中间——两个按钮本身不需要额外的占位控件。
                    row.alignChildren = ["center", "center"];
                    var okBtn = row.add("button", undefined, okLabel);
                    try { okBtn.preferredSize = [76, 24]; } catch (eSz1) { }
                    okBtn.onClick = function () { ans = true; try { win.close(); } catch (eCl1) { } };
                    var noBtn = row.add("button", undefined, noLabel);
                    try { noBtn.preferredSize = [76, 24]; } catch (eSz2) { }
                    noBtn.onClick = function () { ans = false; try { win.close(); } catch (eCl2) { } };

                    win.onClose = function () {
                        if (ans === null) { ans = false; } // × / 系统关闭 ＝ 取消
                        return true;
                    };
                    try { win.defaultElement = noBtn; win.cancelElement = noBtn; } catch (eDef) { }

                    try { win.layout.layout(true); } catch (eLay) { }
                    try { win.center(); } catch (eCen) { }
                    win.show();
                    // 走到这里说明窗口已经关掉：按钮点过就有明确布尔值；
                    // 极端情况下（宿主没回调 onClick 就关了）按「取消」处理，绝不当成确认。
                    return (ans === true);
                } catch (eAll) {
                    try { return (confirm(text) === true); } catch (eCf) { return false; }
                }
            }

            // ---------- 选项窗口资源串自检 ----------
            // ScriptUI 资源串里不能出现「裸换行」：JS 源码里写 helpTip:'第一行\n第二行' 时，
            // \n 会被 JS 先转成真实换行，ScriptUI 解析资源串即报「Invalid resource format」，
            // 进而 ensureOptDlg 抛异常，导致 创建合成 / 解除合成 / 复制合成 / 选项 全部失效。
            // 资源串里要换行必须写 \\n（双反斜杠，交给 ScriptUI 转义）或改用「；」等分隔符。
            // 这里在载入时先试解析一次：一旦写错立刻用明确提示暴露，而不是让所有按钮静默失效。
            (function () {
                var probe = null;
                try {
                    probe = new Window("palette", tcd_scriptName + " · " + qcT("资源串自检"));
                    probe.grp = probe.add(optRes);
                } catch (e) {
                    qc_alert(qcT("选项窗口资源串解析失败：") + e.toString() +
                        qcT("\n\n请检查 QuickComp.jsx 中 optRes 的写法：资源串里不能有裸换行") +
                        qcT("（要换行请写 \\\\n 或用「；」分隔）。"));
                }
            })();

            // ---------- 选项 / 修改合成窗口：每次打开重建，关闭即销毁 ----------
            // 不再常驻复用：Windows ScriptUI 下 dialog 隐藏后再 show 内容不重绘，
            // palette 复用则第二次显示时标题栏 × 失效（onClose 拦截的状态机不可靠）。
            // 重建方案下窗口永远是新的，× 与内容重绘必然正常；控件值经 app.settings
            // 持久化，关闭（「关闭」按钮或 ×）时先 tcd_savePrefs 再销毁，下次重建时恢复。
            var optDlg = null, optDlgAlive = false;
            // 本窗口当前是哪种形态：「all」= 整份设置（点「选项」），「dup」= 只留「复制合成」面板
            //（按住 Ctrl 点「复制合成」）。形态在**创建时**定死，换形态就关掉重建（见 qc_showOptDlg）。
            var optDlgMode = "";
            var csDlg = null, csDlgAlive = false;

            // ---------- 「选项」窗口的两种形态 ----------
            // 形态只影响**显示**：控件一个都不删、值一个都不改 —— 被收起来的那几个面板只是把
            // maximumSize 的高度夹到 0（ScriptUI 的 visible = false 不回收布局占位，见 dup_applyAdv），
            // 所以「复制合成」二级窗口开着时，裁剪 / 匹配时长 / 解除合成 那些入口照样能读到自己的
            // 设置（它们走 myPal.grp.<区块> 的桥接，被夹住的控件仍在、值仍在）。
            // 夹的方向：竖着收面板 = 夹高度；横着收底部那行里的「重置」= 夹宽度（同一套判据）。
            function qc_optSetBox(el, show, vertical) {
                if (el == null) { return; }
                try {
                    if (vertical === true) {
                        el.maximumSize = show ? [QC_ADV_FOLD_MAX, QC_ADV_FOLD_MAX] : [QC_ADV_FOLD_MAX, 0];
                    } else {
                        el.maximumSize = show ? [QC_ADV_FOLD_MAX, QC_ADV_FOLD_MAX] : [0, QC_ADV_FOLD_MAX];
                    }
                    el.visible = show;
                } catch (eBox) { }
            }

            // 套用形态：dup 时只留「复制合成」面板 + 底部「复制」按钮那一行；
            // 「重置」在 dup 形态下收掉 —— 它清的是**整份「选项」**的设置（裁剪 / 匹配时长 /
            // 解除合成 都在里面），而这个窗口里根本看不见那几项，留着等于埋一个误伤的按钮。
            function qc_applyOptMode(g, dlg, mode) {
                var dupOnly = (mode === "dup");
                qc_optSetBox(g.acGrp, !dupOnly, true);
                qc_optSetBox(g.preGrp, !dupOnly, true);
                qc_optSetBox(g.unGrp, !dupOnly, true);
                qc_optSetBox(g.mcGrp, !dupOnly, true);
                qc_optSetBox(g.bkGrp, !dupOnly, true);
                qc_optSetBox(g.dupRunGrp, dupOnly, true);
                try { qc_optSetBox(g.shareGrp.optResetBtn, !dupOnly, false); } catch (eRst) { }
                if (dlg != null) {
                    try { dlg.layout.layout(true); } catch (eL1) { }
                    try { dlg.layout.resize(); } catch (eL2) { }
                }
            }

            function createOptDlg(mode) {
                // 标题：整份设置仍是「选项」；「复制合成」二级窗口改成它自己的名字（版本号照旧带着，
                // 窗口标题是用户唯一能看到装了哪一版的地方）。
                var winTitle = tcd_scriptName + " v" + tcd_version + " · " + qcT("选项");
                if (mode === "dup") {
                    winTitle = tcd_scriptName + " v" + tcd_version + " · " + qcT("复制合成");
                }
                var dlg = new Window("palette", winTitle, undefined, { resizeable: true });
                dlg.grp = dlg.add(optRes);
                // 桥接：让既有代码路径 myPal.grp.<区块> 继续可用
                myPal.grp.preGrp = dlg.grp.preGrp;
                myPal.grp.unGrp = dlg.grp.unGrp;
                myPal.grp.dupGrp = dlg.grp.dupGrp;
                myPal.grp.mcGrp = dlg.grp.mcGrp;
                myPal.grp.bkGrp = dlg.grp.bkGrp;
                myPal.grp.shareGrp = dlg.grp.shareGrp;
                // 自动裁剪的设置整体搬进本窗口（原「自动裁剪」二级窗口已取消），
                // 仍按旧窗口的桥接方式暴露——ac_ctl() 按控件名在 myPal.grp.acGrp 里找控件。
                myPal.grp.acGrp = dlg.grp.acGrp;
                var g = dlg.grp;

                // -------------------- 启用/禁用（随复选框联动） --------------------
                g.dupGrp.advGrp.preSufGrp.preSufDrp.enabled = g.dupGrp.advGrp.preSufGrp.preSufChk.value;
                g.dupGrp.advGrp.preSufGrp.preSufTxt.enabled = g.dupGrp.advGrp.preSufGrp.preSufChk.value;
                g.dupGrp.advGrp.preSufGrp.preSufChk.onClick = function () {
                    g.dupGrp.advGrp.preSufGrp.preSufDrp.enabled = this.value;
                    g.dupGrp.advGrp.preSufGrp.preSufTxt.enabled = this.value;
                }

                g.dupGrp.advGrp.replGrp.replSrchTxt.enabled = g.dupGrp.advGrp.replGrp.replChk.value;
                g.dupGrp.advGrp.replGrp.replReplTxt.enabled = g.dupGrp.advGrp.replGrp.replChk.value;
                g.dupGrp.advGrp.replGrp.replChk.onClick = function () {
                    g.dupGrp.advGrp.replGrp.replSrchTxt.enabled = this.value;
                    g.dupGrp.advGrp.replGrp.replReplTxt.enabled = this.value;
                }

                g.dupGrp.incGrp.incDrp.enabled = g.dupGrp.incGrp.incChk.value;
                g.dupGrp.incGrp.incChk.onClick = function () {
                    g.dupGrp.incGrp.incDrp.enabled = this.value;
                }

                g.dupGrp.incGrp.colDrp.enabled = g.dupGrp.incGrp.colChk.value;
                g.dupGrp.incGrp.colChk.onClick = function () {
                    g.dupGrp.incGrp.colDrp.enabled = this.value;
                }

                g.dupGrp.advGrp.incExcGrp.incExcDrp.enabled = g.dupGrp.advGrp.incExcGrp.incExcChk.value;
                g.dupGrp.advGrp.incExcGrp.incExcTxt.enabled = g.dupGrp.advGrp.incExcGrp.incExcChk.value;
                g.dupGrp.advGrp.incExcGrp.incExcChk.onClick = function () {
                    g.dupGrp.advGrp.incExcGrp.incExcDrp.enabled = this.value;
                    g.dupGrp.advGrp.incExcGrp.incExcTxt.enabled = this.value;
                }

                g.dupGrp.grpFldGrp.grpFldTxt.enabled = g.dupGrp.grpFldGrp.grpFldChk.value;
                g.dupGrp.grpFldGrp.grpFldChk.onClick = function () {
                    g.dupGrp.grpFldGrp.grpFldTxt.enabled = this.value;
                }

                g.dupGrp.advGrp.depGrp.depTxt.enabled = g.dupGrp.advGrp.depGrp.depChk.value;
                g.dupGrp.advGrp.depGrp.depChk.onClick = function () {
                    g.dupGrp.advGrp.depGrp.depTxt.enabled = this.value;
                }

                // ---------------- 下拉框内容 ----------------
                var preSufOptions = ["前缀", "后缀"];
                for (var i = 0; i < preSufOptions.length; i++) {
                    g.dupGrp.advGrp.preSufGrp.preSufDrp.add("item", preSufOptions[i]);
                }
                g.dupGrp.advGrp.preSufGrp.preSufDrp.selection = 1;

                var incOptions = ["首个", "末尾"];
                for (var i = 0; i < incOptions.length; i++) {
                    g.dupGrp.incGrp.incDrp.add("item", incOptions[i]);
                }
                g.dupGrp.incGrp.incDrp.selection = 1;

                var incExcOptions = ["前缀", "后缀", "正则匹配"];
                for (var i = 0; i < incExcOptions.length; i++) {
                    g.dupGrp.advGrp.incExcGrp.incExcDrp.add("item", incExcOptions[i]);
                }
                g.dupGrp.advGrp.incExcGrp.incExcDrp.selection = 1;

                // 解除预合成：变换与效果/遮罩的处理方式
                var unXformOptions = ["烘焙到图层", "控制空层", "丢弃"];
                for (var i = 0; i < unXformOptions.length; i++) {
                    g.unGrp.unAttrGrp.unXformDrp.add("item", unXformOptions[i]);
                }
                g.unGrp.unAttrGrp.unXformDrp.selection = 0;

                var unAttrOptions = ["复制到子图层", "丢弃"];
                for (var i = 0; i < unAttrOptions.length; i++) {
                    g.unGrp.unAttrGrp.unAttrDrp.add("item", unAttrOptions[i]);
                }
                g.unGrp.unAttrGrp.unAttrDrp.selection = 1;

                // 标签颜色：tcd_getColorNames 恒返回 16 项，下标 i 对应 AE 标签索引 i+1。
                // 每项挂 labelIdx 记录真实标签索引，应用颜色时用 labelIdx 而非下拉位置，
                // 避免偏好名称缺失/不可读造成的序号错位（应用错色）。
                // 首项「自动循环」：每份副本自动换色（不用 labelIdx，复制时按游标取色）。
                var autoItem = g.dupGrp.incGrp.colDrp.add("item", QC_COLOR_AUTO);
                autoItem.labelIdx = 0;
                var colors = tcd_getColorNames();
                for (var i = 0; i < colors.length; i++) {
                    var colItem = g.dupGrp.incGrp.colDrp.add("item", colors[i]);
                    colItem.labelIdx = i + 1;
                }
                g.dupGrp.incGrp.colDrp.selection = 0;

                // 匹配时长：目标时长来源 / 嵌套缩放方式
                // 注意：下拉项必须在「载入设置」之前填好——否则恢复时找不到同名项，
                // 用户选过的值会被下面的默认选中覆盖掉（表现为「改了不生效/不保存」）。
                // 第一项「当前时间」＝时间指示器所在位置**再加 1 帧**（把指示器那一帧算进来），
                // 也是默认来源。
                var mcSrcOptions = ["当前时间", "合成时长", "自定义"];
                for (var mi = 0; mi < mcSrcOptions.length; mi++) {
                    g.mcGrp.mcSrcGrp.mcSrcDrp.add("item", mcSrcOptions[mi]);
                }
                g.mcGrp.mcSrcGrp.mcSrcDrp.selection = 0;

                var mcFitOptions = ["关闭", "适合合成", "适合宽度", "适合高度"];
                for (var fi = 0; fi < mcFitOptions.length; fi++) {
                    g.mcGrp.mcOptGrp.mcFitDrp.add("item", mcFitOptions[fi]);
                }
                g.mcGrp.mcOptGrp.mcFitDrp.selection = 0;

                // ---------------- 裁剪合成：下拉的内容（必须在「载入设置」之前填好） ----------------
                // 「精度」档随选项一起移除（。
                // 「全片粗扫」改名「扫描精度」，档名改成分辨率写法。
                // 扫描精度档（值挂在 item.value 上，按名字恢复）
                for (var acCi = 0; acCi < acCoarseItems.length; acCi++) {
                    var acCit = g.acGrp.acOptGrp5.acCoarseDrp.add("item", acCoarseItems[acCi][0]);
                    acCit.value = acCoarseItems[acCi];
                }
                g.acGrp.acOptGrp5.acCoarseDrp.selection = 0;
                // 锚点居中的两种口径（必须在「载入设置」之前填好，文本即存储值）
                for (var acAi = 0; acAi < acAnchorItems.length; acAi++) {
                    var acAit = g.acGrp.acOptGrp4.acAnchorDrp.add("item", acAnchorItems[acAi][0]);
                    acAit.value = acAnchorItems[acAi][1];
                }
                g.acGrp.acOptGrp4.acAnchorDrp.selection = 0;

                // 「自定义」输入框只在来源选「自定义」时可用；载入设置后再统一校正一次
                g.mcGrp.mcSrcGrp.mcSrcDrp.onChange = function () {
                    mc_applyEnable(g);
                };

                // ---------------- 输入校验 ----------------
                g.dupGrp.advGrp.depGrp.depTxt.onChange = function () {
                    if (/^\d+$/.test(this.text) != true) {
                        qc_alert(qcT("错误：深度限制无效。\n必须为正整数。"));
                        this.text = "1";
                    }
                }

                // 「份数」控件从窗口底部（shareGrp）搬进「复制合成」面板，控件名仍是 copyTxt
                // ⇒ app.settings 里的存储键不变（键名取自控件在父级里的属性名），老设置继续生效。
                // 它不在「高级选项」折叠里：复制几份是常用项，折起来会让每次复制都多点一下。
                g.dupGrp.commonGrp.copyTxt.onChange = function () {
                    if (/^[1-9]\d*$/.test(this.text) != true) {
                        qc_alert(qcT("错误：份数无效。\n必须是不小于 1 的整数。"));
                        this.text = "1";
                    }
                }

                // ---------------- 载入&注册设置 ----------------
                // 「高级选项」折叠开关本身也注册：勾选状态与其它设置一样被记住，
                // 默认收起（false），所以「重置」之后面板回到收起状态。
                tcd_loadAndRegPref(g.dupGrp.commonGrp.advChk, false);
                tcd_loadAndRegPref(g.dupGrp.advGrp.preSufGrp.preSufChk, false);
                tcd_loadAndRegPref(g.dupGrp.advGrp.preSufGrp.preSufTxt, "");
                tcd_loadAndRegPref(g.dupGrp.advGrp.replGrp.replChk, false);
                tcd_loadAndRegPref(g.dupGrp.advGrp.replGrp.replSrchTxt, "");
                tcd_loadAndRegPref(g.dupGrp.advGrp.replGrp.replReplTxt, "");
                tcd_loadAndRegPref(g.dupGrp.incGrp.incChk, true);
                tcd_loadAndRegPref(g.dupGrp.incGrp.incDrp, "末尾");
                // 「颜色」默认开启：复制合成时自动给新合成设标签颜色（便于区分副本与原合成），
                // 注册为预置后可记住用户手动取消勾选的选择。
                tcd_loadAndRegPref(g.dupGrp.incGrp.colChk, true);
                // 默认「自动循环」：每次复制自动换色，副本之间、副本与原合成之间都能区分。
                // 迁移：旧版本默认值是固定色「红色」，用户多半没主动选过 → 视同未选择（走自动）；
                // 想固定颜色的话在下拉里重新选一次即可。
                tcd_loadAndRegPref(g.dupGrp.incGrp.colDrp, QC_COLOR_AUTO);
                if (g.dupGrp.incGrp.colDrp.selection != null &&
                    qc_drpKey(g.dupGrp.incGrp.colDrp) === "红色") {
                    g.dupGrp.incGrp.colDrp.selection = 0;
                }

                tcd_loadAndRegPref(g.dupGrp.grpFldGrp.grpFldChk, false);
                tcd_loadAndRegPref(g.dupGrp.grpFldGrp.grpFldTxt, "Duplicated Comps");
                tcd_loadAndRegPref(g.dupGrp.advGrp.incExcGrp.incExcChk, false);
                tcd_loadAndRegPref(g.dupGrp.advGrp.incExcGrp.incExcDrp, "前缀");
                tcd_loadAndRegPref(g.dupGrp.advGrp.incExcGrp.incExcTxt, "_");
                tcd_loadAndRegPref(g.dupGrp.advGrp.depGrp.depChk, false);
                tcd_loadAndRegPref(g.dupGrp.advGrp.depGrp.depTxt, "1");
                tcd_loadAndRegPref(g.dupGrp.advGrp.advChkRow.expChk, true);
                tcd_loadAndRegPref(g.dupGrp.advGrp.advChkRow.dupFtgChk, false);
                tcd_loadAndRegPref(g.dupGrp.advGrp.advChkRow.dupSldChk, false);
                // 「选中副本」默认由「关」改成「开」（复制完就选中新副本，省得自己去找）。
                // 偏好里那条 false 多半是按老默认写进去的（这一项以前默认关），视同未选择 ——
                // 迁移一次就够了：标记写下去之后，用户自己取消勾选会被如实记住，不会再被拉回来。
                try {
                    if (!app.settings.haveSetting(tcd_scriptName, "selDupChkOnMigrated")) {
                        app.settings.saveSetting(tcd_scriptName, "selDupChkOnMigrated", escape("1"));
                        app.settings.saveSetting(tcd_scriptName, "selDupChk", escape("true"));
                    }
                } catch (eSelMig) { }
                tcd_loadAndRegPref(g.dupGrp.commonGrp.selDupChk, true);
                tcd_loadAndRegPref(g.dupGrp.commonGrp.copyTxt, "1");

                // 匹配时长选项（同样持久化）
                // 迁移：旧版本这一项叫「CTI 位置」，改名后把存下来的旧值换成新名字再载入
                try {
                    if (app.settings.haveSetting(tcd_scriptName, "mcSrcDrp") &&
                        unescape(app.settings.getSetting(tcd_scriptName, "mcSrcDrp")) === "CTI 位置") {
                        app.settings.saveSetting(tcd_scriptName, "mcSrcDrp", escape("当前时间"));
                    }
                } catch (eMcMig) { }
                tcd_loadAndRegPref(g.mcGrp.mcSrcGrp.mcSrcDrp, "当前时间");
                tcd_loadAndRegPref(g.mcGrp.mcSrcGrp.mcCusTxt, "00:00:00:00");
                tcd_loadAndRegPref(g.mcGrp.mcOptGrp.mcNestedChk, true);
                tcd_loadAndRegPref(g.mcGrp.mcOptGrp.mcLockedChk, false);
                tcd_loadAndRegPref(g.mcGrp.mcOptGrp.mcFitDrp, "关闭");

                // 逐帧烘焙选项（同样持久化，默认都开）：
                // 「按属性范围」＝每个属性按自己全部关键帧的首尾烘焙；「清理重复」＝
                // 烘焙完把连续相同值的多余关键帧收掉（只留必要的端点，画面不变）。
                tcd_loadAndRegPref(g.bkGrp.bkOptGrp.bkScopeChk, true);
                tcd_loadAndRegPref(g.bkGrp.bkOptGrp.bkDedupChk, true);

                // ---------------- 自动裁剪设置（键名与旧「自动裁剪」窗口完全一致：老设置继续生效） ----------------
                // 「acPngChk」（像素级扫描）/「acPluginChk」（配套插件）/「acVerifyChk」（裁后校验）
                // 三项连同控件一起移除，这里也不再注册——app.settings 里可能留着的旧键不再读取，
                // 行为恒为「测量只走配套插件」。旧键不主动删（用户想回退老版本时设置还在）。
                tcd_loadAndRegPref(g.acGrp.acOptGrp1.acPadChk, false);
                tcd_loadAndRegPref(g.acGrp.acOptGrp1.acPadTxt, "10");
                tcd_loadAndRegPref(g.acGrp.acOptGrp1.acExpChk, false);
                tcd_loadAndRegPref(g.acGrp.acOptGrp1.acExpTxt, "0");
                // 「快速放大」的像素数：只在主面板按钮里用，与裁剪的「扩展」互不影响
                tcd_loadAndRegPref(g.acGrp.acQuickGrp.acQuickTxt, "100");
                tcd_loadAndRegPref(g.acGrp.acOptGrp3.acIncMaskChk, true);
                tcd_loadAndRegPref(g.acGrp.acOptGrp3.acDelMaskChk, false);
                tcd_loadAndRegPref(g.acGrp.acOptGrp4.acSyncChk, true);
                tcd_loadAndRegPref(g.acGrp.acOptGrp4.acAnchorChk, true);  // 裁后锚点居中（默认开启）
                tcd_loadAndRegPref(g.acGrp.acOptGrp4.acAnchorDrp, "图层内容中心");

                // 动作直接报失败——失败消息里已经写明未就绪原因。
                // 所以丢掉这条提前提示不会让人失去排查线索。

                // 扫描精度档：按名字恢复（选项文本即存储值；改动立即落盘，不进关窗批写。
                // 这个下拉不注册进 tcd_prefsToSave——与旧「自动裁剪」窗口的处理保持一致）
                var acSavedCoarse = null;
                try {
                    if (app.settings.haveSetting(tcd_scriptName, "acCoarseDrp")) {
                        acSavedCoarse = unescape(app.settings.getSetting(tcd_scriptName, "acCoarseDrp"));
                    }
                } catch (eAcC) { acSavedCoarse = null; }
                if (acSavedCoarse != null) {
                    // 把旧档名（「2× 粗扫（默认）」等）翻成新档名（「1/2」等），
                    // 否则老设置匹配不上，用户的选择会被静默退回默认档。
                    acSavedCoarse = ac_coarseRename(acSavedCoarse);
                    for (var acCk = 0; acCk < acCoarseItems.length; acCk++) {
                        if (acCoarseItems[acCk][0] === acSavedCoarse) { g.acGrp.acOptGrp5.acCoarseDrp.selection = acCk; break; }
                    }
                }
                g.acGrp.acOptGrp5.acCoarseDrp.onChange = function () {
                    try { app.settings.saveSetting(tcd_scriptName, "acCoarseDrp", escape(qc_drpKey(this))); } catch (eAcC2) { }
                };

                // 预合成选项（移入弹窗后一并持久化）
                tcd_loadAndRegPref(g.preGrp.nameGrp.preTxt, "PreComp");
                tcd_loadAndRegPref(g.preGrp.nameGrp.chkLayerName, true);
                tcd_loadAndRegPref(g.preGrp.modeGrp2.rbMerge, false);
                tcd_loadAndRegPref(g.preGrp.modeGrp2.chkTrim, true);
                // 逐个/合并互斥：由 rbMerge 推导 rbEach，保证总有一个被选中
                g.preGrp.modeGrp2.rbEach.value = !g.preGrp.modeGrp2.rbMerge.value;
                // 方式一变，主面板按钮的提示语跟着换（Ctrl 的含义是取反：逐个 ↔ 合并）
                pre_tipUpdate(g.preGrp.modeGrp2.rbMerge.value === true);
                g.preGrp.modeGrp2.rbEach.onClick = function () { pre_tipUpdate(false); };
                g.preGrp.modeGrp2.rbMerge.onClick = function () { pre_tipUpdate(true); };
                g.preGrp.nameGrp.chkLayerName.onClick = function () {
                    g.preGrp.nameGrp.preTxt.enabled = !this.value;
                };

                // 解除预合成选项（同样持久化）
                tcd_loadAndRegPref(g.unGrp.unAttrGrp.unXformDrp, "烘焙到图层");
                tcd_loadAndRegPref(g.unGrp.unAttrGrp.unAttrDrp, "丢弃");
                tcd_loadAndRegPref(g.unGrp.unNameGrp.unPrependChk, false);
                tcd_loadAndRegPref(g.unGrp.unNameGrp.unPrefixChk, false);
                tcd_loadAndRegPref(g.unGrp.unNameGrp.unPrefixTxt, "");
                tcd_loadAndRegPref(g.unGrp.unOptGrp.unKeepChk, false);
                tcd_loadAndRegPref(g.unGrp.unOptGrp.unDelChk, false);
                g.unGrp.unNameGrp.unPrefixChk.onClick = function () {
                    g.unGrp.unNameGrp.unPrefixTxt.enabled = this.value;
                };

                // 载入后统一校正联动状态
                applyEnableStates(g);
                mc_applyEnable(g);
                // 折叠状态也在载入后套一次：否则窗口一打开，「高级选项」的勾选与折叠区
                // 的显示对不上（勾上是上次记住的状态，面板却还没展开）
                dup_applyAdv(g, dlg);

                // 「高级选项」折叠开关：勾上才展开折叠区（开合不改任何设置值）
                g.dupGrp.commonGrp.advChk.onClick = function () {
                    dup_applyAdv(g, dlg);
                };

                // 自定义时长只接受数字与冒号（同原脚本：填错立刻提示）
                g.mcGrp.mcSrcGrp.mcCusTxt.onChange = function () {
                    if (/^[0-9:.\s]*$/.test(this.text) != true) {
                        qc_alert(qcT("时长只能填数字与冒号，例如 0:00:05:00"));
                        this.text = "00:00:00:00";
                    }
                }

                // 「重置」按钮：先弹窗确认，确认后把**本窗口里的全部设置**还原成默认值。
                // 默认值来源 = tcd_loadAndRegPref(prop, def) 记在控件上的 __qcDef（见 qc_resetPrefsToDefault）。
                // 确认框文案就是一句话，按钮是「确定」「取消」。
                g.shareGrp.optResetBtn.onClick = function () {
                    var yes = qc_confirm(qcT("确定把全部设置还原成默认值？"), qcT("确定"), qcT("取消"));
                    if (yes !== true) { return; } // 取消：一个控件都不动

                    var r = qc_resetPrefsToDefault();

                    // 一个不注册进设置表、改动即落盘的下拉（扫描精度）：单独按默认档名还原，
                    // 并且**连 app.settings 里的键一起写**——它不走 tcd_savePrefs，
                    // 只改控件的话关窗重开会从设置里读回旧值，表现为「重置没生效」。
                    try {
                        var cdrp = g.acGrp.acOptGrp5.acCoarseDrp;
                        var chit = -1;
                        for (var ri = 0; ri < cdrp.items.length; ri++) {
                            var itC = cdrp.items[ri];
                            var keyC = (itC.qcKey != null) ? String(itC.qcKey) : itC.text;
                            if (keyC === AC_COARSE_DEFAULT || itC.text === AC_COARSE_DEFAULT) { chit = ri; break; }
                        }
                        if (chit < 0) {
                            r.skipped++; // 档名对不上：保持原状（宁可不动，也不乱选一项）
                        } else {
                            cdrp.selection = chit;
                            app.settings.saveSetting(tcd_scriptName, "acCoarseDrp", escape(qc_drpKey(cdrp)));
                            r.done++;
                        }
                    } catch (eRd) { r.skipped++; }

                    // 载入设置之后要重新校正的联动状态：与 createOptDlg 末尾那一套完全相同，
                    // 否则会出现「重置后输入框还亮着但复选框已经关掉」这类错位。
                    // 逐个/合并是互斥单选，只注册了 rbMerge，rbEach 由它推导。
                    g.preGrp.modeGrp2.rbEach.value = !g.preGrp.modeGrp2.rbMerge.value;
                    pre_tipUpdate(g.preGrp.modeGrp2.rbMerge.value === true);
                    applyEnableStates(g);
                    mc_applyEnable(g);
                    // 「高级选项」的勾选也是注册过的设置，重置后回到默认（收起），
                    // 所以这里必须与其它联动状态一起套一次，否则勾没了面板还摊着
                    dup_applyAdv(g, dlg);

                    // 立刻落盘（不等关窗）：重置是明确动作，值必须马上存住。
                    // 走 qc_capturePrefs/qc_writePrefs —— 与关窗那条路同一个写入器，
                    // 只写真的变了的项，不整片重写。
                    try { qc_writePrefs(qc_capturePrefs()); } catch (eWrite) { }

                    qc_alert(qcT("已重置：") + r.done + qcT(" 项设置还原成默认值") +
                        (r.skipped > 0 ? qcT("\n跳过 ") + r.skipped + qcT(" 项（控件已失效，或该项没有默认值记录）") : "") + qcT("。"));
                };

                // 「关闭」按钮与 ×：
                // 按钮 → closeOptDlg 里先交还焦点、保存设置并自己关窗；
                // × → onClose 只保存，**绝不再调 close()**（在关闭流程里再关一次是重入销毁）。
                // 两处都把**本窗口**（dlg）报上去：切语言 / 换形态时旧窗是延后销毁的，它那一下
                // 迟到的 onClose 不许碰新窗的状态机（见 closeOptDlg 的注释）。
                g.shareGrp.optCloseBtn.onClick = function () {
                    closeOptDlg(false, dlg);
                };
                dlg.onClose = function () {
                    closeOptDlg(true, dlg);
                };
                // 语言按钮（本窗口左下角）：点一下在中文 / 英文之间切换。
                // 只重刷文案（qc_langize + 重新排版），不重建窗口、不碰任何设置值。
                g.shareGrp.optLangBtn.text = qc_langBtnText();
                g.shareGrp.optLangBtn.onClick = function () {
                    qc_switchLang(dlg);
                };
                // 「复制」按钮（只出现在「复制合成」二级窗口里）：按当前设置就地把复制跑掉 ——
                // 与主面板「复制合成」走同一条路（bpc_doDuplicate 自己会确保窗口在、并读同一批选项）。
                g.dupRunGrp.dupRunBtn.onClick = function () { bpc_doDuplicate(); };

                // 形态（整份设置 / 只留「复制合成」）在**设最小尺寸之前**套好：窗口的最小尺寸按
                // 本形态量出来的内容定，复制窗口才不会被撑成整份「选项」那么高、也才收得掉空白。
                qc_applyOptMode(g, dlg, mode);

                // 拖到任意大小都看得见、点得到
                qc_guardDialogSize(dlg);
                // 语言：资源串写的是中文，英文界面下把整棵树（含下拉项显示名）刷一遍。
                // 放在最后：此时下拉项都已填好（规范值由 qc_langize 记在 item.qcKey 上）。
                qc_langize(dlg);
                return dlg;
            }

            // ---------- 关窗收尾：写设置 / 销毁窗口，全部挪到关闭事件之外 ----------
            // AE 在「窗口里有改动 + 关闭」的路径上会把主窗口最小化（根因与预防见 qc_focusMainPanel）。
            // 收尾则尽量不与关闭动作叠在同一瞬间：
            // · 控件值在关窗前**先抓下来**（此时控件还活着），写入延后；
            // · 窗口销毁也延后（按钮路径先 hide 掉，视觉上立刻关闭）；
            // · 延后收尾里**先销毁窗口、再写设置** —— 偏好写入不要发生在「脚本窗口还在」的时候。
            // 注册一个全局函数（scheduleTask 执行的是字符串，需要一个全局入口）
            function qc_setGlobal(name, fn) {
                try { $.global[name] = fn; return true; } catch (e) { }
                try { this[name] = fn; return true; } catch (e2) { }
                return false;
            }

            function qc_postClose(dlg, alreadyClosing) {
                var ok = qc_setGlobal("__qcPostClose", function () {
                    try { if (dlg != null && alreadyClosing !== true) { dlg.close(); } } catch (e2) { }
                    try { qc_flushPendingPrefs(); } catch (e1) { }
                });
                try {
                    if (!ok) { throw new Error(qcT("无法注册收尾函数")); }
                    app.scheduleTask("try{if(typeof __qcPostClose==='function'){__qcPostClose();}}catch(e){}", 120, false);
                } catch (eSched) {
                    // 宿主不支持 scheduleTask：退回同步收尾（顺序同上）
                    try { if (dlg != null && alreadyClosing !== true) { dlg.close(); } } catch (e5) { }
                    try { qc_flushPendingPrefs(); } catch (e4) { }
                }
            }

            // 关窗前把**焦点与前台**都交还主窗口。这是「改过内容再关二级窗口，AE 被一起最小化」
            // 的根因预防：二级窗口是当前的前台窗口，它一消失，宿主的窗口状态机在这条焦点链里
            // 会把主窗口最小化 —— 只有在窗口消失**之前**先把主窗口置前，消失的那一刻前台已经
            // 是宿主自己，才不给它这个机会。事后再 activate 只是把已经发生的最小化拉回来，
            // 那一下是看得见的（一闪）。
            // 两步都做：① 点一下主面板控件，让焦点离开二级窗口里的输入控件，
            // 顺带提交未确认的文本（涵盖旧版 qc_blurBeforeClose 的作用）；
            // ② activate 主窗口本身 —— 这一步不依赖「面板里的控件能不能拿焦点」，
            // 停靠面板下①不保证生效（面板是主窗口的一部分，控件 active 未必带动整窗前台）。
            function qc_focusMainPanel() {
                try {
                    var btn = myPal && myPal.grp && myPal.grp.mainRow1 && myPal.grp.mainRow1.preBtn;
                    if (btn != null) { btn.active = true; }
                } catch (e) { }
                try { app.activate(); } catch (eAct) { }
            }

            // 关窗（「关闭」按钮 / ×）。
            // fromCloseEvent = true 表示窗口已经在关（× 或系统关闭），不要再调 close()。
            // fromDlg：**回调自己属于哪一个窗口**（按钮与 onClose 都把 dlg 传进来），见下面的注释。
            //
            // 为什么必须认窗口身份：这套状态机只描述「当前那一个」窗口，而切语言 / 换形态都是
            // 「关掉旧窗 → 立刻建新窗」，旧窗的销毁又是**延后 120ms** 做的（qc_postClose 里的
            // dlg.close()）。ScriptUI 的 close() 在关闭前会再调一次该窗口的 onClose
            //（JavaScript Tools Guide：「If an onClose callback is defined for the window, calls that
            // function before closing the window」）——于是 120ms 后旧窗那一刀会把**旧窗的 onClose**
            // 再触发一次。不认身份的话它就把刚建好的新窗当成自己：optDlgAlive 清成 false、optDlg 清成
            // null，新窗留在屏幕上，而右下角「关闭」再点也没反应（closeOptDlg 一看 alive=false 就返回）。
            // 只认「当前那一个」窗口，迟到的旧窗回调一律不做事（它本来就在被销毁的路上）。
            // 进度窗早就是这么防的（见 ProgressDlg.prototype.requestCancel 的「迟到的点击」守卫）。
            function closeOptDlg(fromCloseEvent, fromDlg) {
                if (fromDlg != null && fromDlg !== optDlg) { return; }
                if (!optDlgAlive) { return; }
                optDlgAlive = false;
                optDlgMode = "";
                var dlg = optDlg;
                optDlg = null;
                qc_focusMainPanel(); // 先交还焦点，再让窗口消失
                try { qc_pendingPrefs = qc_capturePrefs(); } catch (eCap) { }
                if (fromCloseEvent !== true) {
                    try { dlg.hide(); } catch (eHide) { } // 立刻看不见，销毁留到收尾里做
                }
                qc_postClose(dlg, fromCloseEvent === true);
            }

            // ---------- 界面语言切换 ----------
            // 按钮上写的是「点一下会切到哪种语言」：中文界面显示 EN，英文界面显示 中文。
            function qc_langBtnText() { return (qc_lang() === "en") ? qcT("中文") : "EN"; }

            // 切换语言：落盘 → 主面板就地重刷（它是常驻面板，不能重建）→
            // 「选项」窗按它一贯的生命周期**关掉重建**（Windows 上就地改文案/改尺寸不可靠，
            // 见「每次打开重建、关闭即销毁」那段注释），用户看到的是它以新语言立刻重开。
            // 只动文案：不碰任何控件值、不碰偏好里的规范值、不重建主面板。
            function qc_switchLang(dlg) {
                qc_saveLang((qc_lang() === "en") ? "zh" : "en");
                qc_langize(myPal);
                try { qc_applyMainLayout(true); } catch (eM) { }
                if (dlg != null && dlg === optDlg && optDlgAlive) {
                    // 记住当前形态：复制窗口里点「EN」也要以**复制窗口**的样子重开，
                    // 不能顺手摊成整份「选项」（closeOptDlg 会把形态清空，所以先抓下来）。
                    var keepMode = optDlgMode;
                    try { closeOptDlg(false, dlg); } catch (eC) { }
                    try { qc_showOptDlg(keepMode); } catch (eN) { }
                }
            }

            // 确保「选项」窗口存在。别的功能（创建/解除/复制/匹配时长/裁剪）只要求**窗口在**、
            // 能读到自己那批设置，所以它们照旧调 ensureOptDlg()（不带形态，形态已定就不再变）——
            // 绝对不能在业务路径里换形态：那会把用户手里的复制窗口关掉重建一遍。
            function ensureOptDlg(mode) {
                if (!optDlgAlive) {
                    qc_flushPendingPrefs(); // 上一次关窗的设置在重建前先落地，避免读到旧值
                    optDlgMode = (mode === "dup") ? "dup" : "all";
                    optDlg = createOptDlg(optDlgMode);
                    optDlgAlive = true;
                }
                return optDlg;
            }

            // 打开「选项」窗口。mode = "dup" 只留「复制合成」面板（按住 Ctrl 点「复制合成」）。
            // 要的形态与当前窗口不同就**关掉重建**（与 qc_switchLang 同一条路）：Windows 上就地改
            // 尺寸 / 改显示不可靠，而窗口本来就是每次打开重建、关闭即销毁的，重建的代价与开一次相同。
            function qc_showOptDlg(mode) {
                var want = (mode === "dup") ? "dup" : "all";
                if (optDlgAlive && optDlgMode !== want) {
                    try { closeOptDlg(false, optDlg); } catch (eClose) { }
                }
                var d = ensureOptDlg(want);
                try { d.layout.layout(true); d.layout.resize(); } catch (eL) { }
                try { d.center(); } catch (eCen) { }
                qc_guardDialogSize(d); // 打开后按实际内容再校对一次最小尺寸
                try { d.show(); } catch (eShow) { }
            }

            // ---------- 修改合成对话框 ----------
            // 三行用同一标签列宽与同一输入框宽，控件成列对齐；文案不带括号。
            var CS_LBL_W = 46;
            var csRes =
                "group { \
                    orientation: 'column', \
                    alignment: ['fill','fill'], \
                    alignChildren: ['fill','top'], \
                    spacing: 8, \
                    margins: 10, \
                    compSetGrp: Panel { \
                        alignment: ['fill','top'], \
                        alignChildren: ['fill','top'], \
                        text:'修改合成', \
                        csDurGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            csDurLbl: StaticText {text:'时长', alignment:['left','center'], preferredSize:[" + CS_LBL_W + ",20]}, \
                            csDurTxt: EditText {text:'0:00:05:00', alignment:['left','center'], preferredSize:[110,20], helpTip:'时:分:秒:帧，按各合成帧率换算'}, \
                            csDurDrd: DropDownList {alignment:['left','center'], preferredSize:[20,20], helpTip:'常用时长'}, \
                            csDurBtn: Button {text:'应用', alignment:['left','center'], preferredSize:[58,22], minimumSize:[46,22], helpTip:'应用到项目面板选中的合成'}, \
                        }, \
                        csDurOptGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            csDurSp: StaticText {text:'', alignment:['left','center'], preferredSize:[" + CS_LBL_W + ",20]}, \
                            csDurRb1: RadioButton {text:'全部图层', alignment:['left','center'], helpTip:'修改所有图层出点，并穿透到子合成'}, \
                            csDurRb2: RadioButton {text:'仅到出点', alignment:['left','center'], helpTip:'仅修改出点≥合成出点的图层，并穿透到子合成'}, \
                            csDurRb3: RadioButton {text:'仅合成', alignment:['left','center'], helpTip:'只改合成时长，不动任何图层'}, \
                        }, \
                        csFpsGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            csFpsLbl: StaticText {text:'帧率', alignment:['left','center'], preferredSize:[" + CS_LBL_W + ",20]}, \
                            csFpsTxt: EditText {text:'24', alignment:['left','center'], preferredSize:[110,20], helpTip:'1-99，可填小数'}, \
                            csFpsDrd: DropDownList {alignment:['left','center'], preferredSize:[20,20], helpTip:'常用帧率'}, \
                            csFpsPenChk: Checkbox {text:'穿透', alignment:['left','center'], helpTip:'同时应用到嵌套子合成'}, \
                            csFpsBtn: Button {text:'应用', alignment:['left','center'], preferredSize:[58,22], minimumSize:[46,22]}, \
                        }, \
                        csSizeGrp: Group { \
                            orientation: 'row', \
                            alignment: ['fill','top'], \
                            csSizeLbl: StaticText {text:'尺寸', alignment:['left','center'], preferredSize:[" + CS_LBL_W + ",20]}, \
                            csSizeWTxt: EditText {text:'1920', alignment:['left','center'], preferredSize:[56,20], helpTip:'宽度，1-30000'}, \
                            csSizeSep: StaticText {text:'×', alignment:['left','center']}, \
                            csSizeHTxt: EditText {text:'1080', alignment:['left','center'], preferredSize:[56,20], helpTip:'高度，1-30000'}, \
                            csSizeDrd: DropDownList {alignment:['left','center'], preferredSize:[20,20], helpTip:'常用尺寸'}, \
                            csSizeAnchorLbl: StaticText {text:'锚点', alignment:['left','center']}, \
                            csSizeAnchorDrp: DropDownList {alignment:['left','center'], preferredSize:[62,20], helpTip:'内容相对该点保持不动，等同 AE 合成设置里的锚点'}, \
                            csSizePenChk: Checkbox {text:'穿透', alignment:['left','center'], helpTip:'同时应用到嵌套子合成'}, \
                            csSizeBtn: Button {text:'应用', alignment:['left','center'], preferredSize:[58,22], minimumSize:[46,22]}, \
                        }, \
                    }, \
                    csBtnRow: Group { \
                        orientation: 'row', \
                        alignment: ['fill','top'], \
                        csAllFill: StaticText {text:'', alignment:['fill','center']}, \
                        csAllBtn: Button {text:'全部应用', alignment:['right','center'], preferredSize:[88,24], minimumSize:[58,22], helpTip:'按当前设置依次应用时长、帧率、尺寸；三步合成一个撤销组'}, \
                        csCloseBtn: Button {text:'关闭', alignment:['right','center'], minimumSize:[58,22]}, \
                    } \
                }";

            // ---------- 尺寸读取小工具：ScriptUI 的 Dimension 既能 .width 也能 [0] ----------
            function qc_dimW(v) {
                if (v == null) { return 0; }
                try { if (typeof v.width === "number") { return v.width; } } catch (e) { }
                try { if (typeof v[0] === "number") { return v[0]; } } catch (e2) { }
                return 0;
            }

            function qc_dimH(v) {
                if (v == null) { return 0; }
                try { if (typeof v.height === "number") { return v.height; } } catch (e) { }
                try { if (typeof v[1] === "number") { return v[1]; } } catch (e2) { }
                return 0;
            }

            // ---------- 对话框尺寸护栏：拖到任意大小都「内容完整、按钮可点」 ----------
            // · 创建时按内容自然尺寸设一次窗口最小尺寸，之后不再改动
            // （拖不到比内容还小：右侧的「应用 / 关闭」按钮不会被裁掉点不着；
            // 只设一次也避免用户手动放大后最小尺寸跟着涨、再也缩不回去）
            // · 拖动过程中只做轻量 layout.resize()，不做深层重排，避免闪烁
            function qc_guardDialogSize(dlg) {
                if (dlg == null) { return; }
                try { dlg.layout.layout(true); } catch (e) { }
                try {
                    var s = dlg.size;
                    var cur = null;
                    try { cur = dlg.minimumSize; } catch (eCur) { cur = null; }
                    var hasMin = (qc_dimW(cur) > 0 && qc_dimH(cur) > 0);
                    var w = qc_dimW(s), h = qc_dimH(s);
                    if (!hasMin && w > 0 && h > 0) {
                        dlg.minimumSize = [w, h];
                    }
                } catch (e2) { }
                try {
                    dlg.onResizing = function () {
                        try {
                            // 最小化/关闭时也会来一次尺寸变化（0 尺寸）：这时不重排，免得跟着乱动
                            if (qc_dimW(this.size) > 0 && qc_dimH(this.size) > 0) { this.layout.resize(); }
                        } catch (e3) { }
                    }
                } catch (e4) { }
            }

            // ---------- 常用参数小箭头菜单 ----------
            // 输入框右侧的小下拉：0 号位只显示一个箭头，其余是「显示名 → 值」；
            // 选中某项就把值写进左侧输入框，然后把箭头复位，视觉上永远是那个小箭头。
            var QC_MENU_ARROW = "▾";

            function qc_presetMenu(drp, items, apply) {
                if (drp == null) { return; }
                drp.add("item", QC_MENU_ARROW);
                for (var i = 0; i < items.length; i++) {
                    var it = drp.add("item", items[i][0]);
                    it.value = items[i][1];
                }
                drp.selection = 0;
                drp.onChange = function () {
                    var sel = this.selection;
                    if (sel == null || sel.index === 0) { return; }
                    try { apply(sel.value); } catch (e) { }
                    try { this.selection = 0; } catch (e2) { }
                };
            }

            // 常用时长 / 帧率 / 尺寸（尺寸只列数值，不加「4K」「横屏」这类说明）
            var csDurPresets = [
                [qcT("1 秒"), "0:00:01:00"], [qcT("2 秒"), "0:00:02:00"], [qcT("3 秒"), "0:00:03:00"],
                [qcT("4 秒"), "0:00:04:00"], [qcT("5 秒"), "0:00:05:00"], [qcT("10 秒"), "0:00:10:00"]
            ];
            var csFpsPresets = [
                ["12", "12"], ["15", "15"], ["24", "24"], ["30", "30"],
                ["48", "48"], ["50", "50"], ["60", "60"]
            ];
            var csSizePresets = [
                ["3840 × 2160", [3840, 2160]], ["2560 × 1440", [2560, 1440]],
                ["1920 × 1080", [1920, 1080]], ["1000 × 1000", [1000, 1000]],
                ["750 × 1624", [750, 1624]]
            ];

            function createCsDlg() {
                var dlg = new Window("palette", tcd_scriptName + " · " + qcT("修改合成"), undefined, { resizeable: true });
                dlg.grp = dlg.add(csRes);
                // 桥接：让既有代码路径 myPal.grp.compSetGrp 继续可用
                myPal.grp.compSetGrp = dlg.grp.compSetGrp;
                var g = dlg.grp;

                // ---------- 修改合成：三个「应用」按钮 + 底部「全部应用」 ----------
                g.compSetGrp.csDurGrp.csDurBtn.onClick = cs_doDuration;
                g.compSetGrp.csFpsGrp.csFpsBtn.onClick = cs_doFrameRate;
                g.compSetGrp.csSizeGrp.csSizeBtn.onClick = cs_doSize;
                // 「全部应用」：把上面三个值一次应用完，三步合进一个撤销组（见 cs_doApplyAll）
                g.csBtnRow.csAllBtn.onClick = cs_doApplyAll;

                // 时长范围默认「全部图层」（属每次任务的选择，不持久化）
                g.compSetGrp.csDurOptGrp.csDurRb1.value = true;

                // 尺寸锚点九宫格（索引 0-8：左上/中上/右上/左中/居中/右中/左下/中下/右下），默认居中
                var csAnchorOptions = ["左上", "中上", "右上", "左中", "居中", "右中", "左下", "中下", "右下"];
                for (var ai = 0; ai < csAnchorOptions.length; ai++) {
                    g.compSetGrp.csSizeGrp.csSizeAnchorDrp.add("item", csAnchorOptions[ai]);
                }
                g.compSetGrp.csSizeGrp.csSizeAnchorDrp.selection = 4;

                // ---------- 常用参数小箭头：选中即填进左侧输入框 ----------
                qc_presetMenu(g.compSetGrp.csDurGrp.csDurDrd, csDurPresets, function (v) {
                    g.compSetGrp.csDurGrp.csDurTxt.text = String(v);
                });
                qc_presetMenu(g.compSetGrp.csFpsGrp.csFpsDrd, csFpsPresets, function (v) {
                    g.compSetGrp.csFpsGrp.csFpsTxt.text = String(v);
                });
                qc_presetMenu(g.compSetGrp.csSizeGrp.csSizeDrd, csSizePresets, function (v) {
                    g.compSetGrp.csSizeGrp.csSizeWTxt.text = String(v[0]);
                    g.compSetGrp.csSizeGrp.csSizeHTxt.text = String(v[1]);
                });

                // 修改合成的输入值也持久化（下次打开弹窗保留上次数值）
                tcd_loadAndRegPref(g.compSetGrp.csDurGrp.csDurTxt, "0:00:05:00");
                tcd_loadAndRegPref(g.compSetGrp.csFpsGrp.csFpsTxt, "24");
                // 迁移：旧版本帧率默认是 25，用户多半没主动改过 → 视同未选择，回到新默认 24
                if (g.compSetGrp.csFpsGrp.csFpsTxt.text === "25") { g.compSetGrp.csFpsGrp.csFpsTxt.text = "24"; }
                tcd_loadAndRegPref(g.compSetGrp.csFpsGrp.csFpsPenChk, false);
                tcd_loadAndRegPref(g.compSetGrp.csSizeGrp.csSizeWTxt, "1920");
                tcd_loadAndRegPref(g.compSetGrp.csSizeGrp.csSizeHTxt, "1080");
                tcd_loadAndRegPref(g.compSetGrp.csSizeGrp.csSizePenChk, false);
                tcd_loadAndRegPref(g.compSetGrp.csSizeGrp.csSizeAnchorDrp, "居中");

                // 「关闭」按钮与 × 同「选项」窗：closeCsDlg 里先交还焦点，× 路径只保存不再嵌套 close()。
                // 两处同样把**本窗口**报上去：「改完关掉、马上再点开」时旧窗是延后销毁的，
                // 它那一下迟到的 onClose 不许把刚建好的新窗的状态机清掉（同 closeOptDlg）。
                g.csBtnRow.csCloseBtn.onClick = function () {
                    closeCsDlg(false, dlg);
                };
                dlg.onClose = function () {
                    closeCsDlg(true, dlg);
                };
                // 拖到任意大小都看得见、点得到：按钮留最小尺寸，窗口不能被拖到比内容还小
                qc_guardDialogSize(dlg);
                // 语言：本窗口每次打开重建，把整棵树的文案刷成当前语言（含下拉项显示名）
                qc_langize(dlg);
                return dlg;
            }

            // 同 closeOptDlg：fromDlg = 回调自己属于哪一个窗口；迟到的旧窗回调直接返回
            //（本窗口也是「关闭即销毁、再点开重建」，旧窗的销毁延后 120ms，close() 还会再触发
            // 一次它的 onClose —— 不认身份就会把新窗的状态机清掉，新窗的「关闭」随之失效）。
            function closeCsDlg(fromCloseEvent, fromDlg) {
                if (fromDlg != null && fromDlg !== csDlg) { return; }
                if (!csDlgAlive) { return; }
                csDlgAlive = false;
                var dlg = csDlg;
                csDlg = null;
                qc_focusMainPanel(); // 同 closeOptDlg：先交还焦点，再让窗口消失
                try { qc_pendingPrefs = qc_capturePrefs(); } catch (eCap) { }
                if (fromCloseEvent !== true) {
                    try { dlg.hide(); } catch (eHide) { }
                }
                qc_postClose(dlg, fromCloseEvent === true);
            }

            function ensureCsDlg() {
                if (!csDlgAlive) {
                    qc_flushPendingPrefs(); // 同上：先把上次关窗的设置落地
                    csDlg = createCsDlg();
                    csDlgAlive = true;
                }
                return csDlg;
            }

            // ==================== 裁剪合成 ====================
            // 三个动作：
            // · 单帧（原「裁剪合成」）：把合成尺寸裁到所选图层内容（alpha）外接框，并整体平移图层使画面不位移；
            // 当前时间无内容的图层跳过；全部无内容则报错（与插件一致）。
            // · 全片（原「全量裁切」）：逐帧整幅渲染分析整个时段，取内容外接框的全时段并集后裁合成尺寸，
            // 保证任何时刻内容都不被截断（取代原「裁剪时长」——不再修改合成时长）。
            // · 蒙版（原「遮罩裁剪」）：按所选图层的某个遮罩外接框裁剪合成，可选裁完删除该遮罩。
            // 内容边界为**像素级**：由配套插件（QuickComp.aex）渲染当前帧 / 逐帧渲染，
            // 直接读渲染缓冲的 alpha 平面定界。拿到的是**所有图层合成后的最终画面 alpha**
            // （遮罩/混合模式/轨道遮罩/调整层/相机透视全部按最终渲染生效），没有逐图层采样的组合盲区。
            var AC_NULL_NAME = "QuickComp Null"; // 空层法用的临时空层名（与插件侧建的那个临时空层同名）

            // 全片裁切的「扫描精度」档位（item.value[1] = 降采样因子 ds）。
            // ds 越大越快：渲染与扫描都按 ds² 省；粗框=真框超集，最多大 ds-1 像素，
            // 由「边界候选帧全分辨率细化」把它收回来。
            // 档名用分辨率写法（1 / 1/2 / 1/4 / 1/8），让用户能
            // 理解到这是分辨率相关的设置。
            // 值仍是降采样因子 ds（item.value[1]），只是显示名从「几倍粗扫」换成「扫描用的分辨率」。
            var acCoarseItems = [
                ["1（全分辨率，默认）", 1],
                ["1/2", 2],
                ["1/4", 4],
                ["1/8（最快）", 8]
            ]

            // 旧档名 → 新档名。这个下拉存的是**档名字符串**，不翻译的话，
            // 用户原来选的「8× 粗扫（最快）」改名后匹配不上任何一项、会静默退回默认档 ——
            // 而这是每帧都要多花时间的静默变化，必须迁。
            var acCoarseOldNames = [
                ["精确 1×（最慢）", "1（全分辨率，默认）"],
                ["2× 粗扫（默认）", "1/2"],
                ["4× 粗扫（快）", "1/4"],
                ["8× 粗扫（最快）", "1/8（最快）"]
            ];
            function ac_coarseRename(name) {
                for (var i = 0; i < acCoarseOldNames.length; i++) {
                    if (acCoarseOldNames[i][0] === name) { return acCoarseOldNames[i][1]; }
                }
                return name;
            }

            // 「重置」按钮要还原的默认档。这个下拉不走 tcd_prefsToSave（改动即落盘），
            // 重置时只能单独按**档名**找回默认项 —— 名字集中在这里，重置逻辑里不再写第二遍字面量，
            // 将来改档名也不会漏改一处。与 createOptDlg 初始化时选中的那一档同名
            //（Reset 按名字找，所以档位顺序以后再变也不受影响）。
            var AC_COARSE_DEFAULT = "1（全分辨率，默认）";

            // 「锚点居中」的两种口径（两种理解都提供，
            // 默认第一种 = AE 原生「图层 > 变换 > 将锚点居中到图层内容」的语义）：
            // content = 锚点移到**图层自己的内容中心**（纯素材空间计算，任何图层都能做）
            // comp = 锚点移到**画幅中心**（用 compPointToSource 把合成中心换算到图层空间，
            // 需要宿主支持该方法，且合成中心的点不一定落在图层内容里——按需选用）
            var acAnchorItems = [
                ["图层内容中心", "content"],
                ["合成中心", "comp"]
            ]

            function ac_num(txt, def) {
                var v = parseFloat(String(txt).replace(/[^0-9.\-]/g, ""));
                return isNaN(v) ? def : v;
            }

            function ac_currentComp() {
                var it = null;
                try { it = app.project.activeItem; } catch (e) { it = null; }
                if (it == null || !(it instanceof CompItem)) { return null; }
                return it;
            }

            // 脚本侧独立数一遍「引用某个合成的图层」：ExtendScript 的 layer.source 只对**真正的
            // 预合成引用层**返回那个合成对象（纯色/素材/文字/形状层的 source 是 FootageItem 或
            // null，永远不会等于一个 CompItem），所以这是对插件枚举的独立核对。
            // 用途：插件用 AEGP_GetLayerSourceItem + ItemID 相等判「引用层」，一旦把
            // **被裁合成自己的图层**误判成引用层，插件会给这些图层「位置 = 裁前快照」（等于把裁
            // 剪的整体平移回退掉、画面留在新画幅之外）并把它们的遮罩整体平移 d（遮罩因此与画面
            // 错位）——用户看到的正是「裁完尺寸正常，但蒙版位置错了、图像内容被蒙版吃掉」。
            function ac_countRefLayers(comp) {
                var n = 0, names = [];
                try {
                    var items = app.project.items;
                    for (var i = 1; i <= items.length; i++) {
                        var it = items[i];
                        if (it == null || !(it instanceof CompItem)) { continue; }
                        if (it === comp) { continue; } // 自己不算引用
                        var nL = 0;
                        try { nL = it.numLayers; } catch (eNL) { nL = 0; }
                        for (var li = 1; li <= nL; li++) {
                            var L = null, src = null;
                            try { L = it.layer(li); } catch (eL) { L = null; }
                            if (L == null) { continue; }
                            try { src = L.source; } catch (eS) { src = null; }
                            if (src === comp) {
                                n++;
                                if (names.length < 3) { names.push(it.name + "/" + L.name); }
                            }
                        }
                    }
                } catch (eAll) { }
                return { n: n, names: names };
            }

            // ---------- 目标合成：与「修改合成」窗口同一套取值约定 ----------
            // ① 时间轴里选中的合成图层 → 它引用的那个嵌套合成；② 项目面板里选中的合成；
            // ③ 都没有时才退回当前打开的合成（报告里说明）。
            // 返回 { items:[{comp, time}], how }：
            // time 是「父合成当前时间」经引用图层的时间映射（时间重映射/伸缩/入点）换算出的
            // 源合成时间——嵌套合成自身的 comp.time 是残留值（通常为 0），直接拿来采样会把
            // 边界算到错误的帧上，裁完当前画面必然位移；找不到引用图层时为 null（回退 comp.time）。
            function ac_targetComps() {
                var items = [];
                var active = ac_currentComp();
                var seen = {};
                if (active != null) {
                    var sel = null;
                    try { sel = active.selectedLayers; } catch (e0) { sel = null; }
                    for (var i = 0; sel != null && i < sel.length; i++) {
                        var src = null;
                        try { src = sel[i].source; } catch (e1) { src = null; }
                        if (!(src instanceof CompItem)) { continue; }
                        var sid = null;
                        try { sid = src.id; } catch (e2) { sid = null; }
                        if (sid != null) {
                            if (seen[sid]) { continue; }
                            seen[sid] = true;
                        }
                        items.push({ comp: src, time: ac_layerSourceTime(sel[i], active) });
                    }
                }
                if (items.length > 0) { return { items: items, how: "selected" }; }

                // 项目面板选中的合成：若在「当前打开的合成」里能找到引用它的图层，
                // 也按该图层换算采样时间（裁的就是当前看到的这一帧）
                var prj = [];
                try {
                    for (var j = 0; j < app.project.selection.length; j++) {
                        var it = app.project.selection[j];
                        if (it instanceof CompItem) {
                            prj.push({ comp: it, time: ac_findRefTime(it, active) });
                        }
                    }
                } catch (e3) { }
                if (prj.length > 0) { return { items: prj, how: "selected" }; }
                if (active != null) { return { items: [{ comp: active, time: null }], how: "active" }; }
                return { items: [], how: "none" };
            }

            // 把父合成的采样时间换算成源合成时间，默认使用父合成的当前时间。
            function ac_layerSourceTime(L, parentComp, parentTime) {
                var pt = parentTime;
                if (typeof pt !== "number" || !isFinite(pt)) {
                    try { pt = parentComp.time; } catch (e0) { pt = 0; }
                }
                var trOn = false;
                try { trOn = (L.timeRemapEnabled === true); } catch (e1) { trOn = false; }
                if (trOn) {
                    var tr = cs_findProp(L, ["ADBE Time Remapping", "Time Remap", "timeRemap"]);
                    if (tr != null) {
                        try {
                            var tv = tr.valueAtTime(pt, false);
                            if (typeof tv === "number" && isFinite(tv)) { return tv; }
                        } catch (e2) { }
                    }
                }
                var st = 100, start = 0;
                try { st = L.stretch; } catch (e3) { st = 100; }
                try { start = L.startTime; } catch (e4) { start = 0; }
                if (st === 0) { st = 100; }
                return (pt - start) * (100 / st);
            }

            function ac_cropSampleTime(comp, t) {
                if (typeof t !== "number" || !isFinite(t)) {
                    try { t = comp.time; } catch (eTime) { t = 0; }
                }
                var duration = 0;
                try { duration = comp.duration; } catch (eDuration) { }
                if (duration > 0) {
                    var frameRate = 0;
                    try { frameRate = comp.frameRate; } catch (eRate) { }
                    var tail = frameRate > 0 ? 0.5 / frameRate : 0.001;
                    t = Math.max(0, Math.min(t, duration - tail));
                }
                return t;
            }

            // 在指定合成里找第一个引用 comp 的图层，换算它的源时间；找不到返回 null
            function ac_findRefTime(comp, active) {
                if (active == null) { return null; }
                var cid = null;
                try { cid = comp.id; } catch (e0) { return null; }
                var n = 0;
                try { n = active.layers.length; } catch (e1) { return null; }
                for (var j = 1; j <= n; j++) {
                    var L = null;
                    try { L = active.layers[j]; } catch (e2) { L = null; }
                    if (L == null) { continue; }
                    var src = null;
                    try { src = L.source; } catch (e3) { src = null; }
                    if (!(src instanceof CompItem)) { continue; }
                    var same = false;
                    try { same = (src.id === cid); } catch (e4) { same = false; }
                    if (same) { return ac_layerSourceTime(L, active); }
                }
                return null;
            }

            // 3D 裁剪留下的场景仍需用原画幅投影。其内部的普通子合成照常进入队列。
            function ac_isCropSceneLayer(parent, layer, source) {
                // 兼容尚未写入标记的 3D 裁剪结果。
                var prefix = parent.name + " 3D ";
                return parent.numLayers === 1 && layer.name === source.name &&
                    layer.threeDLayer !== true && layer.collapseTransformation !== true &&
                    source.name.indexOf(prefix) === 0 &&
                    /^(?:场景|Scene)(?: \d+)?$/.test(source.name.substring(prefix.length)) &&
                    ac_has3DScene(source);
            }

            // 显式栈后序遍历。以合成 ID 去重，同时保留显式目标的采样时间优先级。
            function ac_recursiveTargets(roots, fullRange) {
                var entries = {}, stack = [], ordered = [], targets = [];
                function add(comp, time) {
                    var entry = {
                        comp: comp, name: comp.name, time: fullRange ? null : ac_cropSampleTime(comp, time),
                        started: false, keepSceneSize: comp.comment === AC_CROP_SCENE_COMMENT,
                        nextLayer: 1, layerCount: comp.numLayers
                    };
                    entries[comp.id] = entry;
                    return entry;
                }
                for (var i = 0; i < roots.length; i++) {
                    var item = roots[i];
                    if (!entries[item.comp.id]) { add(item.comp, item.time); }
                }
                for (var j = 0; j < roots.length; j++) {
                    var root = entries[roots[j].comp.id];
                    if (root.started) { continue; }
                    root.started = true;
                    stack.push(root);
                    while (stack.length > 0) {
                        var parent = stack[stack.length - 1];
                        if (parent.nextLayer > parent.layerCount) {
                            ordered.push(stack.pop());
                            continue;
                        }
                        var layer = parent.comp.layer(parent.nextLayer++);
                        if (layer.matchName !== "ADBE AV Layer") { continue; }
                        var source = layer.source;
                        if (!(source instanceof CompItem)) { continue; }
                        var child = entries[source.id];
                        if (!child) {
                            var time = fullRange ? null : ac_layerSourceTime(layer, parent.comp, parent.time);
                            child = add(source, time);
                        }
                        if (!child.keepSceneSize && ac_isCropSceneLayer(parent.comp, layer, source)) {
                            child.keepSceneSize = true;
                        }
                        if (!child.started) {
                            child.started = true;
                            stack.push(child);
                        }
                    }
                }
                for (var k = 0; k < ordered.length; k++) {
                    if (!ordered[k].keepSceneSize) { targets.push(ordered[k]); }
                }
                return targets;
            }

            // 某个合成的「内容图层」：
            // 它就是当前打开的那个合成时，用它自己的图层选择（选了就只算选中的）；
            // 否则用该合成的全部图层（未打开的合成可能残留旧选择，不能拿来做依据）。
            // activeComp：调用方在创建临时合成前抓到的当前合成。递归裁剪传 false，按全部图层计算。
            // 单帧裁剪会建/删临时外层合成，可能扰动 app.project.activeItem——批量处理多个合成时
            // 必须用预先抓好的那份，否则第 2 个及以后的合成判不出「它是当前打开的合成」。
            function ac_compLayers(comp, activeComp) {
                var act = activeComp === false ? null : ((activeComp != null) ? activeComp : ac_currentComp());
                var isActive = false;
                try { isActive = (act != null && act.id === comp.id); } catch (e1) { isActive = false; }
                if (isActive) {
                    var sel = [];
                    try {
                        for (var i = 0; i < comp.selectedLayers.length; i++) { sel.push(comp.selectedLayers[i]); }
                    } catch (e2) { }
                    if (sel.length > 0) { return { layers: sel, usedSel: true }; }
                }
                var all = [];
                try {
                    for (var j = 1; j <= comp.layers.length; j++) { all.push(comp.layers[j]); }
                } catch (e3) { }
                return { layers: all, usedSel: false };
            }

            // 图层是否参与内容判定；返回 null 表示可参与，否则返回跳过原因
            function ac_skipReason(layer, t) {
                try { if (!layer.hasVideo) { return qcT("无视频（空层/相机/灯光）"); } } catch (e0) { return qcT("不是视频图层"); }
                try { if (!layer.enabled) { return qcT("已关闭显示"); } } catch (e1) { }
                try { if (!layer.activeAtTime(t)) { return qcT("当前时间不在图层区间内"); } } catch (e2) { }
                return null;
            }

            // ---------- 遮罩外接框（动作三「蒙版」用，重写） ----------
            // **不再用「取样器 + Source Text 表达式」读遮罩顶点。**
            // 老写法 `L.mask(name).maskPath.valueAtTime(t,false)` 在**表达式引擎**里必然报
            // Error: valueAtTime() 需要一个参数
            // 换成 `.value.vertices` 也拿不到顶点（TypeError: reading 'length' of undefined），
            // 于是表达式被禁用、源文本读回空串、ac_parseBounds 得到 null —— 用户看到的就是
            // 「遮罩「蒙版 1」没有可用形状（顶点为空）」。**报的是假象**：遮罩好好的，是表达式废了。
            // （中文遮罩名与 ASCII 遮罩名报同一个错，与命名无关；对照实验：同一个取样器上
            // 'OK' / thisComp.layer(n).mask(1).name / toComp() 都能正常求值。）
            // ExtendScript 侧一切正常，所以现在直接在脚本里读：
            // · layer.mask(name).maskPath.valueAtTime(t,false) → 顶点 + 进/出切线 + closed 都在；
            // · AVLayer.sourcePointToComp(p)（AE 13.2+）把图层空间点换算到合成空间 ——
            // ExtendScript 没有 toComp（typeof layer.toComp === "undefined"），
            // 只有 sourcePointToComp / compPointToSource，这正是当年把换算塞进表达式的原因。
            // 顶点与贝塞尔控制点一起算外接框，避免曲线鼓包被低估（与老写法同一规则）。
            // layerSpace：要哪个空间的框，由「这次要裁哪个合成」决定——
            // · 裁图层所在的合成 → layerSpace=false，顶点过 sourcePointToComp（合成空间）；
            // · 裁图层引用的那个嵌套合成（预合成引用图层）→ layerSpace=true，直接用
            // 图层空间的顶点：对预合成图层来说图层空间**就是**它源合成的像素空间，
            // 而「裁图层的源项」正是这么要求的（取
            // AEGP_GetLayerSourceItem(activeLayer) 当裁剪目标、并用**该源项的尺寸**
            // 给框定初值）。以前一律按「图层所在的合成」处理，于是「选中带蒙版的
            // 预合成图层」会把父合成裁掉。
            // 返回 { box:{l,t,r,b} | null, n:顶点数, why:"" }；box=null 时 why 说明真实原因。
            function ac_maskBoundsDom(layer, maskName, t, layerSpace) {
                if (layer == null) { return { box: null, n: 0, why: qcT("没有图层") }; }
                var mk = null;
                try { mk = layer.mask(maskName); } catch (e0) { mk = null; }
                if (mk == null) {
                    return { box: null, n: 0, why: qcT("遮罩「") + maskName + qcT("」在图层「") + layer.name + qcT("」上找不到（已改名或删除？）") };
                }
                var sh = null, e1 = "";
                try { sh = mk.maskPath.valueAtTime(t, false); } catch (eA) { e1 = eA.message; sh = null; }
                if (sh == null) {
                    try { sh = mk.maskPath.value; } catch (eB) { if (e1 === "") { e1 = eB.message; } sh = null; }
                }
                if (sh == null) {
                    return { box: null, n: 0, why: qcT("读不到遮罩路径值（") + e1 + qcT("）") };
                }
                var v = null;
                try { v = sh.vertices; } catch (eC) { v = null; }
                if (v == null || typeof v.length !== "number") {
                    return { box: null, n: 0, why: qcT("遮罩路径没有顶点数组") };
                }
                if (v.length === 0) {
                    return { box: null, n: 0, why: qcT("遮罩「") + maskName + qcT("」是空路径（0 个顶点）") };
                }
                var it = null, ot = null;
                try { it = sh.inTangents; } catch (eD) { it = null; }
                try { ot = sh.outTangents; } catch (eE) { ot = null; }
                // 图层空间 → 合成空间：ExtendScript 只有 sourcePointToComp（AE 13.2+）。
                // 注意直接写成 layer.sourcePointToComp(p) —— 宿主方法是宿主对象上的
                // 原生函数，抓成变量再用 .call 调在 ExtendScript 里不可靠（直接调用才通过）。
                // layerSpace=true 时**不做换算**：图层空间对「预合成引用图层」来说就是
                // 它引用的那个合成的像素空间（宿主动遮罩时按
                // newW/oldW 缩放引用层顶点，说明顶点就是存在源合成像素空间里的），
                // 而「蒙版」要裁的正是那个嵌套合成时，要的就是这个空间的框。
                var mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9, mapped = 0;
                var useMapper = !layerSpace;
                if (useMapper) {
                    var haveMapper = false;
                    try { haveMapper = (typeof layer.sourcePointToComp === "function"); } catch (eF) { haveMapper = false; }
                    if (!haveMapper) {
                        return { box: null, n: v.length, why: qcT("这个 AE 没有 AVLayer.sourcePointToComp（需要 AE 13.2 以上），无法把遮罩顶点换算到合成空间") };
                    }
                }
                var pts = [], i = 0;
                for (i = 0; i < v.length; i++) {
                    pts.length = 0;
                    if (v[i] != null) { pts.push([v[i][0], v[i][1]]); }
                    if (ot != null && ot[i] != null) { pts.push([v[i][0] + ot[i][0], v[i][1] + ot[i][1]]); }
                    if (it != null && it[i] != null) { pts.push([v[i][0] + it[i][0], v[i][1] + it[i][1]]); }
                    for (var k = 0; k < pts.length; k++) {
                        var q = pts[k];
                        if (useMapper) {
                            q = null;
                            try { q = layer.sourcePointToComp(pts[k]); } catch (eM) { q = null; }
                        }
                        if (q == null || q.length < 2) { continue; }
                        if (q[0] < mnx) { mnx = q[0]; }
                        if (q[0] > mxx) { mxx = q[0]; }
                        if (q[1] < mny) { mny = q[1]; }
                        if (q[1] > mxy) { mxy = q[1]; }
                        mapped++;
                    }
                }
                if (mapped === 0) {
                    return { box: null, n: v.length, why: qcT("遮罩顶点的坐标换算全部失败（sourcePointToComp 抛异常）") };
                }
                return {
                    box: { l: Math.floor(mnx), t: Math.floor(mny), r: Math.ceil(mxx), b: Math.ceil(mxy) },
                    n: v.length, why: ""
                };
            }

            // 遮罩名 → 1 基索引（找不到返回 -1）。插件侧要 0 基，脚本侧显示/删除用 1 基，
            // 所以两边都以「名字」为准再各自换算，避免索引错位（加取样器层会改变图层索引，
            // 老写法就栽在这类索引漂移上）。
            function ac_maskIndexOf(layer, maskName) {
                var n = 0;
                try { n = layer.mask.numProperties; } catch (eN) { return -1; }
                for (var i = 1; i <= n; i++) {
                    var nm = "";
                    try { nm = layer.mask(i).name; } catch (eI) { nm = ""; }
                    if (nm === maskName) { return i; }
                }
                return -1;
            }

            function ac_unionBounds(u, b) {
                if (b == null) { return u; }
                if (u == null) { return { l: b.l, t: b.t, r: b.r, b: b.b }; }
                if (b.l < u.l) { u.l = b.l; }
                if (b.t < u.t) { u.t = b.t; }
                if (b.r > u.r) { u.r = b.r; }
                if (b.b > u.b) { u.b = b.b; }
                return u;
            }

            // 边界夹到画幅内（含端点像素坐标）；非法返回 null
            function ac_clampBounds(b, w, h) {
                if (b == null) { return null; }
                if (b.l < 0) { b.l = 0; }
                if (b.t < 0) { b.t = 0; }
                if (b.r > w - 1) { b.r = w - 1; }
                if (b.b > h - 1) { b.b = h - 1; }
                if (b.r < b.l || b.b < b.t) { return null; }
                return b;
            }

            // 边界是否已经占满整幅。内容边界本来就被夹在画幅内，所以一旦占满，
            // 再测多少帧都不可能更大 —— 逐帧扫描可以就此收工。
            function ac_boundsIsFull(b, w, h) {
                if (b == null) { return false; }
                return (b.l <= 0 && b.t <= 0 && b.r >= w - 1 && b.b >= h - 1);
            }

            // 边界面积（只用来给精测帧排序：框大的帧最可能已经把画幅铺满）
            function ac_boundsArea(b) {
                if (b == null) { return -1; }
                return (b.r - b.l + 1) * (b.b - b.t + 1);
            }

            // 「只按所选图层算」时：临时隐藏未选的可见内容层，让整幅渲染只含所选内容
            // （只对所选图层裁剪）。按索引识别所选图层（Layer 对象不能 === 比较）；
            // 调整层自身不产生 alpha，保留它渲染以免改变所选图层的外观。
            // 返回 { hidden, hideFail }；hidden 用 ac_restoreHidden 还原。
            function ac_hideUnselected(comp, cl) {
                var hidden = [], hideFail = 0;
                if (cl == null || cl.usedSel !== true) { return { hidden: hidden, hideFail: 0 }; }
                var selIdx = {};
                for (var si = 0; si < cl.layers.length; si++) {
                    var sIdx = null;
                    try { sIdx = cl.layers[si].index; } catch (eSI) { sIdx = null; }
                    if (sIdx != null) { selIdx[sIdx] = true; }
                }
                for (var li = 1; li <= comp.layers.length; li++) {
                    var cL = comp.layers[li];
                    var cIdx = null;
                    try { cIdx = cL.index; } catch (eCI) { cIdx = null; }
                    if (cIdx == null || selIdx[cIdx]) { continue; }
                    var hasV = false, isAdj = false, isEn = false;
                    try { hasV = (cL.hasVideo === true); } catch (eHV) { hasV = false; }
                    if (!hasV) { continue; }
                    try { isAdj = (cL.adjustmentLayer === true); } catch (eAJ) { isAdj = false; }
                    if (isAdj) { continue; }
                    try { isEn = (cL.enabled === true); } catch (eEN) { isEn = false; }
                    if (!isEn) { continue; }
                    var wasLockedH = false;
                    try { wasLockedH = (cL.locked === true); if (wasLockedH) { cL.locked = false; } } catch (eLH) { wasLockedH = false; }
                    var hiddenOk = false;
                    try { cL.enabled = false; hiddenOk = (cL.enabled === false); } catch (eEH) { hiddenOk = false; }
                    if (hiddenOk) {
                        hidden.push({ layer: cL, wasLocked: wasLockedH });
                    } else {
                        hideFail++;
                        if (wasLockedH) { try { cL.locked = true; } catch (eLH2) { } }
                    }
                }
                return { hidden: hidden, hideFail: hideFail };
            }

            function ac_restoreHidden(hidden) {
                if (hidden == null) { return; }
                for (var hI = 0; hI < hidden.length; hI++) {
                    try { hidden[hI].layer.enabled = true; } catch (eHR) { }
                    if (hidden[hI].wasLocked) { try { hidden[hI].layer.locked = true; } catch (eHR2) { } }
                }
            }

            // 按控件名在「裁剪合成」设置区内取控件：不写死分组路径，避免改名/挪组后静默取到默认值
            function ac_ctl(name) {
                var g = null;
                try { g = myPal.grp.acGrp; } catch (e) { g = null; }
                if (g == null) { return null; }
                // 分组名在 optRes 里定义，只做「按名找控件」用；名字里的序号是历史序，
                // 允许有断号（acOptGrp2 装的是「全分辨率采样」，随该选项一起删除，
                // acOptGrp6 装的是插件状态行，删除），所以这里也照着实际存在的组列。
                var groups = ["acOptGrp1", "acQuickGrp", "acOptGrp3", "acOptGrp4", "acOptGrp5"];
                for (var i = 0; i < groups.length; i++) {
                    try { if (g[groups[i]][name] != null) { return g[groups[i]][name]; } } catch (e2) { }
                }
                try { if (g[name] != null) { return g[name]; } } catch (e3) { }
                return null;
            }

            // 采样用选项（控件缺失时用默认值）
            // `verify`（裁后校验）/ `png`（像素级扫描）/ `plugin`（配套插件）三个字段已删除——
            // 三个控件连同功能一起移除，测量恒走插件。调用方读到的 undefined 不再有任何分支意义，
            // 所以相关判断（`opts.plugin !== false` 等）也一并删掉，不留「看起来还能关」的假开关。
            // `nativeCrop` 字段删除（全脚本从没读过它）。
            // `quick`＝「快速放大」按钮每次外扩的像素数（控件缺失/非法时退回默认 100）。
            function ac_readOpts() {
                var o = { pad: 0, exp: 0, quick: 100, incMask: true, delMask: false, syncNested: true, coarse: 2, anchorCenter: false, anchorMode: "content" };
                var c = null;
                c = ac_ctl("acPadChk");
                if (c != null && c.value) {
                    c = ac_ctl("acPadTxt");
                    if (c != null) { o.pad = Math.max(0, Math.round(ac_num(c.text, 0))); }
                }
                c = ac_ctl("acExpChk");
                if (c != null && c.value) {
                    c = ac_ctl("acExpTxt");
                    if (c != null) { o.exp = Math.max(0, Math.round(ac_num(c.text, 0))); }
                }
                c = ac_ctl("acQuickTxt");
                if (c != null) { o.quick = Math.max(0, Math.round(ac_num(c.text, 100))); }
                c = ac_ctl("acIncMaskChk");
                if (c != null) { o.incMask = (c.value === true); }
                c = ac_ctl("acDelMaskChk");
                if (c != null) { o.delMask = (c.value === true); }
                c = ac_ctl("acSyncChk");
                if (c != null) { o.syncNested = (c.value === true); }
                c = ac_ctl("acAnchorChk");
                if (c != null) { o.anchorCenter = (c.value === true); }
                c = ac_ctl("acAnchorDrp");
                if (c != null) {
                    try {
                        var aSel = c.selection;
                        o.anchorMode = (aSel != null && aSel.value != null) ? aSel.value : "content";
                    } catch (eASel) { o.anchorMode = "content"; }
                }
                c = ac_ctl("acCoarseDrp");
                if (c != null) {
                    try {
                        var selC = c.selection;
                        if (selC != null && selC.value != null) { o.coarse = selC.value[1]; }
                    } catch (eSelC) { }
                }
                // 裁剪恒走插件（见 ac_cropComp 的说明），这里不再有开关。
                return o;
            }

            // 临时关掉/还原图层遮罩（「包含遮罩」关闭时用：按未加遮罩的内容算边界）
            function ac_masksSetEnabled(layer, on) {
                var saved = [];
                try {
                    var n = layer.mask.numProperties;
                    for (var i = 1; i <= n; i++) {
                        var m = layer.mask(i);
                        var old = null;
                        try { old = m.enabled; m.enabled = on; } catch (e) { continue; }
                        saved.push({ m: m, v: old });
                    }
                } catch (e2) { }
                return saved;
            }

            function ac_masksRestore(saved) {
                for (var i = 0; i < saved.length; i++) {
                    try { saved[i].m.enabled = saved[i].v; } catch (e) { }
                }
            }

            // ==================== 像素级 alpha 扫描 ====================
            // 测量方式：渲染一帧 → 对画幅里**每一个像素**判定 alpha > 0 → 取全体非透明
            // 像素的最小/最大行与列（全扫、不提前退出 ⇒ 像素级精确，1 像素细线与 alpha=1 的半透明点都不漏）。
            // ExtendScript 读不到像素，所以这件事由配套插件（QuickComp.aex）在 AE 进程内做：
            // 它拿到渲染缓冲后直接在内存里扫 alpha 平面，mask/混合模式/轨道遮罩/调整层/相机透视
            // 全按最终画面生效。

            // 整个合成的遮罩开关（「包含遮罩」关闭时临时关掉再还原）
            function ac_compMasksSet(comp, on) {
                var saved = [];
                try {
                    for (var i = 1; i <= comp.layers.length; i++) {
                        saved = saved.concat(ac_masksSetEnabled(comp.layers[i], on));
                    }
                } catch (eM) { }
                return saved;
            }

            // 单帧测量统一入口。
            // 只按所选图层算 → 临时隐藏未选内容层；「包含遮罩」关 → 临时关掉全部遮罩；
            // 渲染当前帧 → 扫 alpha → 换算/夹到合成像素。
            // 返回 { ok, bounds, hideFail, why, backend }：ok=false 表示插件没测出来（调用方直接报失败）；
            // ok=true 且 bounds=null 表示画面全透明（有效结果）。
            function ac_measureFrameAny(comp, t, opts, cl, errs) {
                var res = { ok: false, bounds: null, hideFail: 0, why: "", backend: "" };
                var hiddenRec = ac_hideUnselected(comp, cl);
                res.hideFail = hiddenRec.hideFail;
                var savedMasks = null;
                try {
                    if (!opts.incMask) { savedMasks = ac_compMasksSet(comp, false); }
                    return ac_measureFrameBackend(comp, t, opts, cl, errs, res);
                } finally {
                    if (savedMasks != null) { ac_masksRestore(savedMasks); }
                    ac_restoreHidden(hiddenRec.hidden);
                }
            }

            // 单帧测量后端本体：隐藏未选图层 / 关遮罩由调用方处理（ac_measureFrameAny 每次自己
            // 处理；ac_measureUnion 在整个测量生命周期里统一处理一次，见其顶部说明）。
            // res 由调用方创建并传入（hideFail 已由调用方填好），这里只填测量结果。
            // poll（可选）透传给 ac_pluginMeasure：批发出前问一次「用户是否已请求取消」——
            // 全片测量的先验帧是全分辨率渲染，大合成上一帧就要好几秒，不能成为取消盲区。
            function ac_measureFrameBackend(comp, t, opts, cl, errs, res, poll) {
                var rp = ac_pluginMeasure(comp, [t], opts, 1, errs, null, null, poll);
                if (rp != null && rp.ok === true) {
                    res.ok = true;
                    res.backend = "plugin";
                    res.bounds = (rp.frames.length > 0) ? rp.frames[0] : null;
                    return res;
                }
                // 只走插件：没测出来就把插件的原话当成失败原因带出去（调用方直接报失败）。
                res.why = (rp != null && rp.why !== "") ? rp.why : qcT("配套插件没有应答");
                return res;
            }

            // ==================== 配套插件后端（QuickComp.aex） ====================
            // 为什么要有插件：PNG 后端每帧要付「PNG 编码 + 落盘 +
            // 起 PowerShell 扫一批」的税，而 AE 的渲染本身两边都要付。插件用
            // AEGP_RenderAndCheckoutFrame 拿到渲染缓冲后直接在内存里扫 alpha 平面，没有编码、没有
            // 磁盘、没有第二个进程、没有解码。
            // 契约（全部走 %TEMP%/QuickCompCrop 下的两个文本文件，纯 ASCII 键值行）：
            // ① 脚本写 request.txt（含 nonce）
            // ② app.executeCommand(菜单命令 id) —— 同步执行插件
            // ③ 插件渲染 → 扫 alpha → 写 response.txt（回带同一个 nonce）
            // ④ 脚本读回 response.txt
            // 插件只做「在指定时间、指定降采样因子下渲染并返回 alpha 外接框」这一件事，
            // 裁什么、留白多少、要不要按所选图层算，全部仍旧由脚本决定。
            // 插件不存在 / 命令找不到 / 协议对不上 / 超时 —— 一律返回 ok:false，调用方自动换回 PNG 后端。
            var AC_PLUGIN_MENU = "QuickComp Crop Measure";
            var AC_PLUGIN_SUBDIR = "QuickCompCrop";
            var AC_PLUGIN_REQ = "request.txt";
            var AC_PLUGIN_RSP = "response.txt";
            var AC_PLUGIN_CANCEL = "cancel.flag";
            var AC_PLUGIN_CHUNK = 96; // 每批帧数的**上限**：每次 executeCommand 最多测多少帧。
                                                // 固定开销（写请求 / 执行命令 / 等应答各一次）与进度条刷
                                                // 新粒度的折中，批次越大千帧级扫描的固定开销越小。
            var AC_PLUGIN_BUDGET_MS = 600; // 每批**连续占用主线程**的时间预算（毫秒）。批大小按上一
                                                // 批的实际耗时自适应（见 ac_pluginMeasure）：宿主在这段时间
                                                // 里不处理消息，窗口会短暂不响应、进度条不动，所以批次宁小
                                                // 勿大；跑得快的批次会一路扩到 AC_PLUGIN_CHUNK。下限是 1 帧
                                                //（单帧渲染本身就超过预算时批次没法再小），那种情况靠插件
                                                // 对 cancel.flag 的轮询中止当前批次。
            var ac_pluginBusy = 0; // 正在执行插件命令（executeCommand 到应答读回之间）的层数。
                                                // 只有在这段窗口里写 cancel.flag 才有意义：它让插件在自己的
                                                // 渲染回调里中止当前批次，不必等这一批跑完。
            var ac_pluginCache = null; // 探测结果缓存（同一次 AE 会话内不变）
            var ac_pluginSeq = 0; // nonce 序号（每次请求递增，防止读到上一轮应答）

            // 插件 IPC 目录（%TEMP%/QuickCompCrop）；create=true 时不存在就建
            function ac_pluginDir(create) {
                var d = null;
                try { d = new Folder(Folder.temp.fsName + "/" + AC_PLUGIN_SUBDIR); } catch (e0) { return null; }
                if (d == null) { return null; }
                try {
                    if (create === true && !d.exists) { d.create(); }
                } catch (e1) { }
                return d;
            }

            function ac_pluginFilePath(name) {
                var d = ac_pluginDir(true);
                if (d == null) { return null; }
                try { return new File(d.fsName + "/" + name); } catch (e) { return null; }
            }

            function ac_pluginWriteFile(f, text) {
                if (f == null) { return false; }
                try { f.encoding = "UTF-8"; f.open("w"); f.write(text); f.close(); return true; }
                catch (e) { try { f.close(); } catch (e2) { } return false; }
            }

            function ac_pluginReadFile(f) {
                if (f == null) { return null; }
                try {
                    if (f.exists !== true) { return null; }
                    f.encoding = "UTF-8";
                    f.open("r");
                    var s = f.read();
                    f.close();
                    return s;
                } catch (e) { try { f.close(); } catch (e2) { } return null; }
            }

            // 探测：菜单命令能不能找到 + 插件能不能应答 ping。结果缓存。
            // 返回 { ok, id, ver, why }
            function ac_pluginDetect() {
                if (ac_pluginCache != null) { return ac_pluginCache; }
                var r = { ok: false, id: 0, ver: "", why: "" };

                var id = 0;
                try { id = app.findMenuCommandId(AC_PLUGIN_MENU); } catch (e0) { id = 0; }
                if (id == null || id === 0) {
                    r.why = qcT("没找到菜单命令「") + AC_PLUGIN_MENU + qcT("」（插件未安装，或装了但没重启 AE）");
                    ac_pluginCache = r;
                    return r;
                }
                r.id = id;

                var dir = ac_pluginDir(true);
                if (dir == null) {
                    r.why = qcT("创建 IPC 目录失败（Folder.temp 不可用）");
                    ac_pluginCache = r;
                    return r;
                }

                var nonce = ac_pluginNonce();
                var reqF = ac_pluginFilePath(AC_PLUGIN_REQ);
                var rspF = ac_pluginFilePath(AC_PLUGIN_RSP);
                if (reqF == null || rspF == null) {
                    r.why = qcT("无法构造 IPC 文件对象");
                    ac_pluginCache = r;
                    return r;
                }
                try { rspF.remove(); } catch (eRm) { }

                var reqTxt = "QCROP 1\nnonce=" + nonce + "\nop=ping\nitemId=0\nname=\njobCount=0\n";
                if (!ac_pluginWriteFile(reqF, reqTxt)) {
                    r.why = qcT("写 ") + AC_PLUGIN_REQ + qcT(" 失败（") + reqF.fsName + qcT("）");
                    ac_pluginCache = r;
                    return r;
                }

                var call = ac_pluginExec(id);
                if (call.ok !== true) {
                    r.why = call.why;
                    ac_pluginCache = r;
                    return r;
                }

                var txt = ac_pluginAwaitResponse(rspF, nonce);
                if (txt == null) {
                    r.why = qcT("插件没有写回 ") + AC_PLUGIN_RSP + qcT("（命令已执行但无应答；协议版本不匹配？）");
                    ac_pluginCache = r;
                    return r;
                }
                var resp = ac_pluginParse(txt);
                if (resp == null || resp.kv["nonce"] !== nonce) {
                    r.why = qcT("应答的 nonce 对不上（疑似残留文件或其它工具占用同一目录）");
                    ac_pluginCache = r;
                    return r;
                }
                if (resp.kv["plugin"] !== "QuickComp") {
                    r.why = qcT("应答来自未知插件「") + resp.kv["plugin"] + qcT("」（应当是 QuickComp；") +
                        qcT("若装的是旧的 QuickCompCrop.aex，请替换为 plugin\\build\\Release\\QuickComp.aex）");
                    ac_pluginCache = r;
                    return r;
                }
                // 注意：ping 的 ok 只代表插件活着；目标合成不存在时 ok=0 也属正常，
                // 所以这里不看 ok，只看协议字段。
                r.ok = true;
                r.ver = resp.kv["ver"] || "";
                ac_pluginCache = r;
                return r;
            }

            // 原来这里有个 ac_pluginRefreshStatus(控件)，把插件版本 / 未就绪原因写到窗口里。
            // 插件未就绪的反馈并没有丢：三个裁剪动作在测量失败时会把 ac_pluginDetect() 的原话
            // （含「没找到菜单命令」「插件没有写回 response.txt」等）写进结果并弹窗，
            // 比原来那个只能看不能点的标签更靠得住（见 ac_doCrop / ac_doFullCrop 的失败分支）。

            // 连通性失败（命令没被触发 / 拿不到应答 / 协议不符）时把探测结果降级，
            // 避免整个会话里每次调用都白等一个超时预算。注意只对**连通性**失败降级：
            // 单帧渲染失败、目标合成找不到这类"插件活着但这批数据有问题"不降级。
            // 而且要连续 2 次才降级 —— AE 冷启动后第一次渲染可能很慢，单次超时不代表坏掉。
            var ac_pluginConnFails = 0;
            function ac_pluginDisable(why) {
                ac_pluginConnFails++;
                if (ac_pluginConnFails < 2) { return; }
                try { ac_pluginCache = { ok: false, id: 0, ver: "", why: why }; } catch (e) { }
            }

            function ac_pluginNonce() { ac_pluginSeq++;
                var t = 0;
                try { t = new Date().getTime(); } catch (e) { t = 0; }
                return "" + t + "-" + ac_pluginSeq + "-" + Math.floor(Math.random() * 1000000);
            }

            // 触发插件命令（同步）。返回 { ok, why }
            // app.executeCommand 是**同步**的：插件在它里面把整批帧渲染完才返回。
            // ac_pluginBusy 括住这段窗口，好让「取消」知道此刻写 cancel.flag 有用
            //（插件在渲染回调里轮询它，节流 250ms）。
            function ac_pluginExec(id) {
                try {
                    ac_pluginBusy++;
                    app.executeCommand(id);
                } catch (e) {
                    return { ok: false, why: "app.executeCommand(" + id + qcT(") 抛异常：") + e.toString() };
                } finally {
                    ac_pluginBusy--;
                }
                return { ok: true, why: "" };
            }

            // 请插件中止当前批次。只在命令真在执行中才写 —— 否则会留下一个陈旧标志，
            // 把下一次测量当场取消掉（每个请求发出前会先删掉这个文件，但两边不是原子的）。
            function ac_pluginRequestCancel() {
                if (ac_pluginBusy <= 0) { return false; }
                var f = ac_pluginFilePath(AC_PLUGIN_CANCEL);
                if (f == null) { return false; }
                return ac_pluginWriteFile(f, "cancel\n");
            }
            // 取消的落实要能从 BPC_Main 作用域的 qc_progCancelled 里调到上面这个函数
            // （内层名字外层看不见），所以在这里把入口登记一次；面板建好后一直有效。
            qc_pluginCancelReq = ac_pluginRequestCancel;

            // 等 response.txt 落地并校验 nonce。
            // ⚠ 关键事实：插件是在 `app.executeCommand` 里**同步**跑完的 —— 那条调用一返回，
            // 应答就已经在磁盘上了。所以这里只做一次即时检查，再给一个很短的保险窗口。
            // 把预算放到 20 秒是个错误：ExtendScript 的循环会**阻塞 AE 主线程**，
            // 一旦应答因任何原因没读到，AE 就会「转圈无法操作」很久，而那段等待什么也换不来
            // （插件早就跑完了）。所以：短窗口 + 失败即走，绝不长时间自旋。
            var AC_PLUGIN_WAIT_MS = 3000;
            function ac_pluginAwaitResponse(rspF, nonce) {
                var rounds = Math.ceil(AC_PLUGIN_WAIT_MS / 50);
                for (var i = 0; i < rounds; i++) {
                    var txt = ac_pluginReadFile(rspF);
                    if (txt != null && txt.length > 0) {
                        // 可能是上一轮的残留：nonce 必须在里面
                        if (String(txt).indexOf("nonce=" + nonce) >= 0) { return txt; }
                    }
                    // 第一次轮询不睡：同步调用正常情况下这里就该拿到
                    if (i === 0) { continue; }
                    try { $.sleep(50); } catch (eS) { /* 没有 $.sleep 就只轮询不睡 */ }
                }
                return null;
            }

            // 插件报错时把**整份应答**带进错误项 —— 一行 err=NNN 没法定位，尤其是
            // errText 为空的情况。同时把请求也带出来，便于对照。
            function ac_pluginErrDetail(rp) {
                try {
                    var parts = [];
                    for (var k in rp.kv) { if (rp.kv.hasOwnProperty(k)) { parts.push(k + "=" + rp.kv[k]); } }
                    for (var n = 0; n < rp.notes.length && n < 4; n++) { parts.push("note=" + rp.notes[n]); }
                    return qcT(" [应答: ") + parts.join(" ") + "]";
                } catch (e) { return ""; }
            }
            // 响应文本 → { kv:{}, jobs:[], notes:[] }
            function ac_pluginParse(text) {
                if (text == null) { return null; }
                var lines = String(text).split(/[\r\n]+/);
                var out = { kv: {}, jobs: [], notes: [] };
                var sawMagic = false;
                for (var i = 0; i < lines.length; i++) {
                    var s = String(lines[i]).replace(/^\s+|\s+$/g, "");
                    if (s === "") { continue; }
                    if (!sawMagic) {
                        if (s.indexOf("QCROP") === 0) { sawMagic = true; }
                        continue;
                    }
                    var eq = s.indexOf("=");
                    if (eq < 0) { continue; }
                    var k = s.substring(0, eq).replace(/^\s+|\s+$/g, "").toLowerCase();
                    var v = s.substring(eq + 1).replace(/^\s+|\s+$/g, "");
                    if (k === "note") { out.notes.push(v); continue; }
                    if (k.length > 3 && k.substring(0, 3) === "job") {
                        var idx = parseInt(k.substring(3), 10);
                        if (!isNaN(idx)) { out.jobs[idx] = v; }
                        continue;
                    }
                    out.kv[k] = v;
                }
                if (!sawMagic) { return null; }
                return out;
            }

            // 单个 job 应答行 → { kind:"box"|"empty"|"err", b:{l,t,r,b}, text }
            function ac_pluginJobLine(v, w, h) {
                if (v == null) { return { kind: "err", text: qcT("应答里没有这一帧") }; }
                var s = String(v);
                if (s === "EMPTY" || s.indexOf("EMPTY|") === 0) { return { kind: "empty" }; }
                if (s.indexOf("ERR|") === 0) { return { kind: "err", text: s.substring(4) }; }
                var a = s.split("|");
                if (a.length < 4) { return { kind: "err", text: qcT("应答行格式不对：") + s }; }
                var l = parseFloat(a[0]), t = parseFloat(a[1]), r = parseFloat(a[2]), b = parseFloat(a[3]);
                if (!isFinite(l) || !isFinite(t) || !isFinite(r) || !isFinite(b)) {
                    return { kind: "err", text: qcT("应答行数值不合法：") + s };
                }
                var bb = ac_clampBounds({ l: l, t: t, r: r, b: b }, w, h);
                if (bb == null) { return { kind: "err", text: qcT("应答框非法（l>r 或 t>b）：") + s }; }
                return { kind: "box", b: bb };
            }

            // 用插件测一批时间点。ds>1 时插件返回的是**覆盖框**（块对齐超集），
            // ds==1 时是精确框 —— 与 PNG 后端同一套语义。
            // 返回 { ok, frames:[bounds|null], union, why, backend:"plugin", dsUsed, canceled }
            // roiBoxes（可选，与 times 对齐）：每帧的「内容框超集」提示（粗扫阶段的粗框）。
            // 插件 1.2.0+ 在 ds=1 时用它做感兴趣区域渲染：只渲染框内像素，结果与全帧
            // 渲染逐像素一致但便宜得多；渲染结果不符合预期时插件自动回退全帧渲染。
            // 旧版插件会忽略 job 行多余的字段，无需版本闸。
            // poll（可选）：每批**发出之前**问一次「用户是否已请求取消」。这一问是取消的主入口：
            // 键盘手势（Ctrl+Shift）由它现读键态，宿主空闲期间落下的按钮点击也在这里被认到。
            // 返回 true = 取消。批次大小按上一批的实际耗时自适应，见下面的 chunk。
            function ac_pluginMeasure(comp, times, opts, ds, errs, hook, roiBoxes, poll) {
                var res = { ok: false, frames: [], union: null, why: "", backend: "plugin", dsUsed: ds, canceled: false, failed: 0,
                    saturated: false, scannedN: 0, prunedN: 0 };
                var w = 0, h = 0, nm = "";
                try { w = comp.width; h = comp.height; nm = comp.name; } catch (e0) {
                    res.why = qcT("读不到合成属性"); return res;
                }
                if (times == null || times.length === 0) { res.ok = true; return res; }
                res.frames = [];
                for (var z = 0; z < times.length; z++) { res.frames[z] = null; }

                var det = ac_pluginDetect();
                if (det.ok !== true) { res.why = det.why; return res; }

                var id = 0;
                try { id = comp.id; } catch (eId) { id = 0; }
                if (typeof id !== "number" || !isFinite(id) || id <= 0) { id = 0; }

                var cancelF = ac_pluginFilePath(AC_PLUGIN_CANCEL);
                var reqF = ac_pluginFilePath(AC_PLUGIN_REQ);
                var rspF = ac_pluginFilePath(AC_PLUGIN_RSP);
                if (reqF == null || rspF == null) { res.why = qcT("无法构造 IPC 文件对象"); return res; }
                if (cancelF != null) { try { cancelF.remove(); } catch (eC0) { } }

                // 位深对齐：按工程位深请求渲染 world。AE 的帧缓存（含用户预览留下的缓存帧）
                // 按渲染参数做键、位深是其中之一——以前恒发 worldType=8，工程是 16/32bpc 时
                // 必然缓存未命中、整帧重渲染；按工程位深请求，预览过的帧可直接命中 AE 缓存
                // （探针帧、精测帧这类 ds=1 的渲染基本零成本）。16/32 位 world 的 alpha 扫描
                // 由插件处理，位深只影响扫描耗时（毫秒级），远比一次渲染便宜。
                var wt = 8;
                try {
                    var pBits = app.project.bitsPerChannel;
                    if (pBits === 16) { wt = 16; } else if (pBits === 32) { wt = 32; }
                } catch (eWT) { wt = 8; }

                // 批大小：首批恒 1 帧 —— 用最小的代价量出这一帧的真实成本（渲染 + 扫描 + IPC），
                // 之后按「预算 ÷ 批耗时」自适应，一路扩到 AC_PLUGIN_CHUNK 为止。
                // ds==1 时首批 1 帧另有一层好处：精确框一帧就足以判定「并集已占满画幅」，
                // 后面那些帧连渲染都不必发出去。
                var chunk = 1;
                var chunkMax = AC_PLUGIN_CHUNK;
                if (chunkMax < 1) { chunkMax = 1; }
                var batchNo = 0;
                var i = 0;
                while (i < times.length) {
                    // 上一批跑完之后用户有没有请求取消？hook 的判定发生在这之前，
                    // 而且按钮点击只在宿主空闲时才会被派发 —— 不在这里再问一次就要白跑一整批。
                    if (poll != null) {
                        var pc = false;
                        try { pc = (poll() === true); } catch (ePoll) { pc = false; }
                        if (pc) { res.canceled = true; break; }
                    }
                    var n = Math.min(chunk, times.length - i);
                    batchNo++;
                    var tBatch0 = (new Date()).getTime();
                    var nonce = ac_pluginNonce();
                    var txt = "QCROP 1\n";
                    txt += "nonce=" + nonce + "\n";
                    txt += "op=measure\n";
                    txt += "itemId=" + id + "\n";
                    txt += "name=" + ac_pluginSanitize(nm) + "\n";
                    txt += "worldType=" + wt + "\n";
                    txt += "downsample=" + ds + "\n";
                    txt += "jobCount=" + n + "\n";
                    for (var k = 0; k < n; k++) {
                        txt += "job" + k + "=" + ac_fixed6(times[i + k]) + "|" + ds;
                        // ROI 提示只随 ds=1 的精测发送（粗扫阶段尚无任何框可言）
                        var rb = (roiBoxes != null && ds === 1) ? roiBoxes[i + k] : null;
                        if (rb != null && isFinite(rb.l) && isFinite(rb.t) &&
                            isFinite(rb.r) && isFinite(rb.b) && rb.r >= rb.l && rb.b >= rb.t) {
                            txt += "|" + Math.round(rb.l) + "|" + Math.round(rb.t) + "|" +
                                Math.round(rb.r) + "|" + Math.round(rb.b);
                        }
                        txt += "\n";
                    }
                    try { rspF.remove(); } catch (eRm) { }
                    if (!ac_pluginWriteFile(reqF, txt)) {
                        res.why = qcT("写 ") + AC_PLUGIN_REQ + qcT(" 失败（") + reqF.fsName + qcT("）");
                        return res;
                    }
                    var call = ac_pluginExec(det.id);
                    if (call.ok !== true) {
                        res.why = call.why;
                        ac_pluginDisable(qcT("app.executeCommand 失败：") + call.why);
                        return res;
                    }
                    var raw = ac_pluginAwaitResponse(rspF, nonce);
                    if (raw == null) {
                        res.why = qcT("插件第 ") + batchNo + qcT(" 批没有应答（") + n + qcT(" 帧，t=") +
                            ac_fixed6(times[i]) + qcT(" 起）");
                        // 命令没被触发 / 插件没跑起来 —— 本会话不再尝试，直接走 PNG 后端
                        ac_pluginDisable(res.why + qcT("（本会话内不再尝试插件后端）"));
                        return res;
                    }
                    var rp = ac_pluginParse(raw);
                    if (rp == null) {
                        res.why = qcT("插件应答无法解析");
                        ac_pluginDisable(res.why);
                        return res;
                    }
                    if (rp.kv["ok"] !== "1") {
                        res.why = qcT("插件报错") + (rp.kv["errtext"] ? qcT("：") + rp.kv["errtext"] : qcT("（err=") + rp.kv["err"] + qcT("）")) +
                            ac_pluginErrDetail(rp);
                        // 目标合成找不到是硬错误，直接把原因带出去
                        arrNotesToErrs(rp, errs);
                        return res;
                    }
                    // 插件报的画幅与脚本认知不一致 → 合成在测量期间被改过，这轮结果不可信
                    var pw = parseFloat(rp.kv["compwidth"]), ph = parseFloat(rp.kv["compheight"]);
                    if (isFinite(pw) && isFinite(ph) && pw > 0 && ph > 0 && (Math.abs(pw - w) > 0.5 || Math.abs(ph - h) > 0.5)) {
                        res.why = qcT("合成尺寸在测量期间变了（脚本认为 ") + w + "×" + h + qcT("，插件读到 ") + pw + "×" + ph + qcT("）");
                        return res;
                    }
                    // 插件没渲染就作答的帧数（1.3.0+：提示已在已知并集内 / 并集已铺满画幅）。
                    // 老插件没有这个键 → 0，不影响任何判断，只用于报告。
                    var prn = parseInt(rp.kv["prunedn"], 10);
                    if (isFinite(prn) && prn > 0) { res.prunedN += prn; }
                    for (var m = 0; m < n; m++) {
                        var jl = ac_pluginJobLine(rp.jobs[m], w, h);
                        if (jl.kind === "err") {
                            // 插件按 cancel.flag 中止了这一批：剩下的帧被它标成 canceled。
                            // 这不是「这一帧测失败」，而是用户取消 —— 半截并集拿去裁会裁掉内容，
                            // 所以整段测量作废，由调用方报「已取消、工程未改动」。
                            if (jl.text === "canceled") { res.canceled = true; break; }
                            res.failed++;
                            if (res.why === "") { res.why = qcT("插件测第 ") + (i + m + 1) + qcT(" 帧失败：") + jl.text; }
                            res.frames[i + m] = null;
                        } else if (jl.kind === "empty") {
                            res.frames[i + m] = null;
                        } else {
                            res.frames[i + m] = jl.b;
                            res.union = ac_unionBounds(res.union, jl.b);
                        }
                    }
                    // 批大小自适应：按这一批（含固定开销）的实际耗时换算下一批能塞几帧，
                    // 让它连续占用主线程的时间贴着 AC_PLUGIN_BUDGET_MS。宿主在这段时间里不处理
                    // 消息（窗口不重绘、点击不被派发），批越小这些停顿越短 —— 进度条更能走、
                    // 也能更快回到「宿主空闲」那一刻去认按钮点击。
                    var tBatch = (new Date()).getTime() - tBatch0;
                    if (tBatch > 0) {
                        var estN = Math.floor((AC_PLUGIN_BUDGET_MS * n) / tBatch);
                        if (estN < 1) { estN = 1; }
                        if (estN > chunkMax) { estN = chunkMax; }
                        chunk = estN;
                    }
                    if (res.canceled === true) { break; }
                    i += n;
                    res.scannedN = i;
                    if (hook != null) {
                        if (hook(i, times.length, times[i - 1], "coarse", ds) === false) { res.canceled = true; break; }
                        // 块间让出主线程：宿主只在自己空闲时处理消息（重绘 / 派发点击），
                        // 让多久按这一批的实际耗时自适应（1/8，夹在 1~300ms）——快合成 / 缓存命中的
                        // 批几乎不多付代价；单帧渲染就要好几秒的大合成则让出一个真正够宽的空档。
                        // 注意：取消**不依赖**这个空档（宿主不派发点击时点击进不来），
                        // 键盘手势那条通道才是长扫描里的主力，见 ProgressDlg 的注释。
                        var yieldMs = Math.floor(tBatch / 8);
                        if (!(yieldMs >= 1)) { yieldMs = 1; }
                        if (yieldMs > 300) { yieldMs = 300; }
                        try { $.sleep(yieldMs); } catch (eSlp) { }
                    }
                    // 并集已占满画幅：剩下的帧不可能再扩大边界，直接收工（不再发后续批次）
                    if (ds === 1 && ac_boundsIsFull(res.union, w, h)) { res.saturated = true; break; }
                }
                res.ok = true;
                return res;
            }

            // ---------- 原生遮罩外接框（插件的 op=maskbounds） ----------
            // 插件用 AEGP 读同一条遮罩路径，再按宿主自己的「图层 → 合成」矩阵换算（父子级、
            // 缩放、旋转、3D 都由 AE 算），只读、不改工程（stateChanged 恒为 0）。
            // 好处：① 不依赖表达式引擎（老写法就死在表达式上，见 ac_maskBoundsDom 顶部注释）；
            // ② 不必在合成里建临时取样器层（不再污染撤销组，也不再让图层索引漂移）；
            // ③ 少一次 DOM 逐点换算。
            // 返回 { tried, ok, box, verts, why }：
            // tried=false → 插件没就绪/没开启，调用方直接走 DOM；
            // tried=true, ok=false → 插件在，但这次没测出来（why 里是插件原话），调用方同样回退 DOM。
            // 版本号比较："1.0.0" >= "1.0.0"（逐段数字比；拿不到版本号按不满足处理）
            function ac_verAtLeast(ver, need) {
                var a = String(ver == null ? "" : ver).split(".");
                var b = String(need).split(".");
                for (var i = 0; i < 3; i++) {
                    var x = parseInt(a[i], 10), y = parseInt(b[i], 10);
                    if (!isFinite(x)) { x = 0; }
                    if (!isFinite(y)) { y = 0; }
                    if (x > y) { return true; }
                    if (x < y) { return false; }
                }
                return true;
            }

            // layerSpace：true 时请求 maskSpace=layer，即要「图层空间」的框
            // （＝预合成引用图层之源合成的像素空间，裁那个嵌套合成时用）。
            // 注意 itemId/name 始终是**图层所在的合成**——插件要靠它按索引找到图层；
            // 空间只由 maskSpace 决定。
            // **版本闸**：maskSpace 是插件 1.0.0 起就有的键，更老的插件会忽略它、照样返回
            // **合成空间**的框——对「裁嵌套合成」就是一个错空间的框（会裁错位置）。所以老插件
            // 直接不试，交回脚本 DOM（DOM 那条路不依赖插件版本）。
            function ac_pluginMaskBounds(comp, layerIndex1, maskIndex1, errs, layerSpace) {
                var res = { tried: false, ok: false, box: null, verts: -1, why: "" };
                if (comp == null) { res.why = qcT("没有合成"); return res; }
                if (!(layerIndex1 >= 1) || !(maskIndex1 >= 1)) { res.why = qcT("图层/遮罩位置非法"); return res; }

                var det = ac_pluginDetect();
                if (det.ok !== true) { res.why = det.why; return res; }
                res.tried = true;
                if (layerSpace === true && !ac_verAtLeast(det.ver, "1.0.0")) {
                    res.tried = false;
                    res.why = qcT("插件 v") + (det.ver || "?") + qcT(" 不认识 maskSpace（要插件 1.0.0 以上）");
                    return res;
                }

                var id = 0;
                try { id = comp.id; } catch (eId) { id = 0; }
                if (typeof id !== "number" || !isFinite(id) || id <= 0) { id = 0; }
                var nm = "";
                try { nm = comp.name; } catch (eNm) { nm = ""; }

                var reqF = ac_pluginFilePath(AC_PLUGIN_REQ);
                var rspF = ac_pluginFilePath(AC_PLUGIN_RSP);
                if (reqF == null || rspF == null) { res.why = qcT("无法构造 IPC 文件对象"); return res; }

                var nonce = ac_pluginNonce();
                var txt = "QCROP 1\n";
                txt += "nonce=" + nonce + "\n";
                txt += "op=maskbounds\n";
                txt += "itemId=" + id + "\n";
                txt += "name=" + ac_pluginSanitize(nm) + "\n";
                // 插件按 AEGP 编号取图层/遮罩（0 基），ExtendScript 是 1 基
                txt += "maskLayerIndex=" + (layerIndex1 - 1) + "\n";
                txt += "maskIndex=" + (maskIndex1 - 1) + "\n";
                txt += "maskSpace=" + (layerSpace === true ? "layer" : "comp") + "\n";

                try { rspF.remove(); } catch (eRm) { }
                if (!ac_pluginWriteFile(reqF, txt)) {
                    res.why = qcT("写 ") + AC_PLUGIN_REQ + qcT(" 失败（") + reqF.fsName + qcT("）");
                    return res;
                }
                var call = ac_pluginExec(det.id);
                if (call.ok !== true) {
                    res.why = call.why;
                    ac_pluginDisable(qcT("app.executeCommand 失败：") + call.why);
                    return res;
                }
                var raw = ac_pluginAwaitResponse(rspF, nonce);
                if (raw == null) {
                    res.why = qcT("插件没有应答（遮罩测量）——命令未触发或插件没能写盘");
                    ac_pluginDisable(res.why + qcT("（本会话内不再尝试插件后端）"));
                    return res;
                }
                var rp = ac_pluginParse(raw);
                if (rp == null) { res.why = qcT("插件应答无法解析"); ac_pluginDisable(res.why); return res; }
                arrNotesToErrs(rp, errs);
                if (rp.kv["ok"] !== "1") {
                    // 注意：这里的失败**不是**连通性问题（插件活着、协议对得上），
                    // 所以只回退 DOM，不调 ac_pluginDisable。
                    res.why = qcT("插件报错") + (rp.kv["errtext"] ? qcT("：") + rp.kv["errtext"] : qcT("（err=") + rp.kv["err"] + qcT("）")) +
                        ac_pluginErrDetail(rp);
                    return res;
                }
                // 应答键统一小写
                var ml = parseFloat(rp.kv["maskl"]), mt = parseFloat(rp.kv["maskt"]);
                var mr = parseFloat(rp.kv["maskr"]), mb = parseFloat(rp.kv["maskb"]);
                if (!isFinite(ml) || !isFinite(mt) || !isFinite(mr) || !isFinite(mb)) {
                    res.why = qcT("插件应答里没有可用的遮罩框（maskL/T/R/B）");
                    return res;
                }
                if (mr < ml || mb < mt) {
                    res.why = qcT("插件给的遮罩框是反的（") + ml + "," + mt + ".." + mr + "," + mb + qcT("）");
                    return res;
                }
                res.ok = true;
                res.box = { l: ml, t: mt, r: mr, b: mb };
                var vn = parseInt(rp.kv["maskverts"], 10);
                res.verts = isFinite(vn) ? vn : -1;
                return res;
            }

            function ac_pluginSanitize(s) {
                return String(s == null ? "" : s).replace(/[\r\n=]/g, " ");
            }

            function ac_fixed6(v) {
                var n = Number(v);
                if (!isFinite(n)) { n = 0; }
                var s = n.toFixed(6);
                return s;
            }

            // 插件笔记 → 报告里的「未处理项」：只挑**真问题**。
            // 插件每次成功也会写几行「这次拿到的是哪个版本的套件」（AEGP Comp/Layer/Stream Suite version N），
            // 那是排查用的信息、不是错误 —— 原样塞进 errs，一次完全成功的裁剪也会报「有 3 项未能按预期处理」，
            // 真正的失败原因反而被这堆版本号埋掉。
            function arrNotesToErrs(rp, errs) {
                if (rp == null || rp.notes == null || errs == null) { return; }
                for (var i = 0; i < rp.notes.length && i < 3; i++) {
                    var note = "";
                    try { note = String(rp.notes[i]); } catch (eN0) { continue; }
                    if (/^\s*AEGP\s+[\w ]*Suite\s+version\s+\d+/i.test(note)) { continue; }   // 纯版本信息
                    try { errs.push(qcT("插件：") + note); } catch (e) { }
                }
            }

            // 多帧测量后端本体：隐藏未选图层 / 关遮罩由调用方处理。ac_measureFramesAny 每次
            // 自己处理（单帧 / 蒙版路径用）；ac_measureUnion 在整个测量生命周期（探针帧 → 粗扫
            // → 精测）里统一处理一次——每 hide/restore 一轮，AEGP 渲染时间戳就动一次，插件
            // 测量缓存整个被清掉，逐阶段包一层等于脚本自己把缓存反复弄失效。
            function ac_measureFramesBackend(comp, times, opts, cl, errs, hook, ds, roiBoxes, poll) {
                var r = ac_pluginMeasure(comp, times, opts, ds, errs, hook, roiBoxes, poll);
                if (r == null) {
                    r = {
                        ok: false, frames: [], union: null, exact: true, ds: 1,
                        coarseN: 0, refineN: 0, candidates: 0, hideFail: 0,
                        backend: "none", failed: 0, canceled: false,
                        why: qcT("配套插件没有应答")
                    };
                }
                return r;
            }

            // ---------- 粗扫 → 细化 ----------
            // 为什么成立：降采样扫描里，world 的第 X 列覆盖合成像素 [X*ds, (X+1)*ds-1]；
            // 只要该块内有任何一个 alpha>0 的像素，降采样后的 alpha 就 >0（区域平均），于是
            // coarse_l = minCol*ds <= true_l 且  true_l <= coarse_l + ds - 1
            // coarse_r = (maxCol+1)*ds-1 >= true_r 且  coarse_r <= true_r + ds - 1
            // 即粗框**恒为真框的超集**、且最多大 ds-1 像素。
            // 由此可证：全时段真并集的每一条边，都一定由「粗框触到粗并集该边」的那些帧取得 ——
            // 那些帧在 ds=1 下重量一遍，取它们的并集就是**逐像素等价于全帧全分辨率测量**的结果。
            // 候选帧过多时（内容静态、很多帧同界）退化为均匀采样，报告里标注「近似」并把
            // 误差上界（ds-1 像素）写清楚。
            // ds == 1 时不做粗扫，直接精确测量（与旧行为完全一致）。
            function ac_measureUnion(comp, times, opts, cl, errs, hook, poll) {
                var out = {
                    ok: false, frames: [], union: null, exact: true,
                    ds: 1, coarseN: 0, refineN: 0, candidates: 0,
                    hideFail: 0, backend: "", failed: 0, canceled: false, why: "",
                    saturated: false, scannedN: 0, probeN: 0, prunedN: 0
                };
                // 状态上提：一次全片测量的整个生命周期（先验帧 → 粗扫 → 精测）只做一次
                // 「隐藏未选图层 / 关遮罩」与还原。以前每个阶段各自 hide/restore，每轮都对
                // 工程做两次改动——而插件用 AEGP 渲染时间戳做测量缓存的整体失效信号，逐阶段
                // 刷新等于脚本自己把缓存（含上一次测量留下的全部结果）反复清空。
                var hiddenRec = ac_hideUnselected(comp, cl);
                out.hideFail = hiddenRec.hideFail;
                var savedMasks = null;
                try {
                    if (!opts.incMask) { savedMasks = ac_compMasksSet(comp, false); }
                    return ac_measureUnionRun(comp, times, opts, cl, errs, hook, out, poll);
                } finally {
                    if (savedMasks != null) { ac_masksRestore(savedMasks); }
                    ac_restoreHidden(hiddenRec.hidden);
                }
            }

            // ac_measureUnion 的测量本体（状态由调用方处理）；out 由调用方创建传入。
            // poll 一路透传给各阶段（粗扫 / 精测）的每一批：见 ac_pluginMeasure 的说明。
            function ac_measureUnionRun(comp, times, opts, cl, errs, hook, out, poll) {
                var w = 0, h = 0;
                try { w = comp.width; h = comp.height; } catch (e0) { out.why = qcT("读不到合成尺寸"); return out; }

                var dsC = Math.round(Number(opts.coarse));
                if (!isFinite(dsC) || dsC < 1) { dsC = 1; }
                if (dsC > 8) { dsC = 8; }
                // 画幅降完太小就没意义（块数太少，粗框损失大、收益小）
                if (dsC > 1 && (w / dsC < 16 || h / dsC < 16)) { dsC = 1; }
                out.ds = dsC;

                // ---- 先验帧（只用于 ds>1）----
                // 降采样框是超集，粗扫阶段没有「并集已铺满画幅」这种可用结论，只能把整段粗扫
                // 跑完；而内容本来就把画幅铺满的合成（带满幅背景板）恰恰是最常见的「无需裁剪」，
                // 逐帧扫完再没有任何可裁之处。所以这里先用全分辨率测一帧：它铺满画幅时整段扫描
                // 当场结束；否则这一帧的结果也不浪费——它落在候选帧里时直接当作已精测帧计入并集。
                var probeIdx = -1;
                var probeBox = null;
                if (dsC > 1 && times.length > 0) {
                    var pbr = ac_measureFrameBackend(comp, times[0], opts, cl, errs,
                        { ok: false, bounds: null, hideFail: 0, why: "", backend: "" }, poll);
                    if (pbr != null && pbr.ok === true) {
                        probeIdx = 0;
                        probeBox = pbr.bounds;   // null = 该帧画面全透明（合法结果）
                        out.probeN = 1;
                        out.backend = pbr.backend;
                        // out.hideFail 已由 ac_measureUnion 按本次隐藏记录填好（后端不再自行隐藏）
                        if (ac_boundsIsFull(probeBox, w, h)) {
                            out.ok = true;
                            out.exact = true;
                            out.saturated = true;
                            out.scannedN = 1;
                            out.union = probeBox;
                            out.frames[0] = probeBox;
                            return out;
                        }
                    }
                }

                var coarse = ac_measureFramesBackend(comp, times, opts, cl, errs, hook, dsC, null, poll); if (coarse == null || coarse.ok !== true) {
                    out.why = (coarse != null && coarse.why !== "") ? coarse.why : qcT("测量后端不可用");
                    return out;
                }
                out.backend = coarse.backend;
                out.failed = coarse.failed;
                out.canceled = (coarse.canceled === true);
                out.coarseN = times.length;
                // 粗扫实际测了多少帧（ds==1 时它会提前结束，见 ac_pluginMeasure）
                out.scannedN = (coarse.scannedN != null && coarse.scannedN > 0) ? coarse.scannedN : times.length;
                out.saturated = (coarse.saturated === true);
                out.prunedN = (coarse.prunedN > 0) ? coarse.prunedN : 0;

                if (out.canceled === true) {
                    // 用户取消：粗扫只跑了半截，它的并集**不完整**（拿它裁会裁掉内容）。
                    // 直接收工报取消（ok 保持 true，调用方按 canceled 走「工程未改动」那条路），
                    // 也省下后面整段精测 —— 取消不该再让用户等一轮全分辨率复测。
                    out.ok = true;
                    out.frames = coarse.frames;
                    out.union = null;
                    return out;
                }

                if (dsC === 1) {
                    out.ok = true;
                    out.frames = coarse.frames;
                    out.union = coarse.union;
                    out.exact = true;
                    return out;
                }

                var cu = coarse.union;
                if (cu == null) {
                    // 全时段无内容：粗扫已经能确定（超集为空 ⇒ 真集为空）
                    out.ok = true;
                    out.frames = coarse.frames;
                    out.union = null;
                    out.exact = true;
                    return out;
                }

                // 候选帧：粗框触到粗并集的任一条边（相等即触到 —— 粗框恒包含于并集内）
                var cand = [];
                for (var i = 0; i < coarse.frames.length; i++) {
                    var b = coarse.frames[i];
                    if (b == null) { continue; }
                    if (b.l === cu.l || b.r === cu.r || b.t === cu.t || b.b === cu.b) { cand.push(i); }
                }
                out.candidates = cand.length;

                // 候选超过上限时均匀采样。注意：这时**不能**只用细化帧的并集 ——
                // 没被采到的候选帧的真实内容可能伸到采样并集之外（会裁掉内容）。
                // 所以未细化的帧一律用它的**粗框**（真框超集）兜住，保证「绝不裁掉内容」，
                // 代价是最多多留 ds-1 像素；报告里标「近似」。
                // 上限自适应：最多为「总帧数/4」次全分辨率补测，避免候选极多时反而比全测更慢。
                var sampled = false;
                var cap = Math.max(32, Math.ceil(times.length / 4));
                if (cand.length > cap) {
                    var pick = [];
                    var stepN = cand.length / cap;
                    for (var q = 0; q < cap; q++) {
                        pick.push(cand[Math.floor(q * stepN)]);
                    }
                    cand = pick;
                    sampled = true;
                    out.exact = false;
                }

                if (cand.length === 0) {
                    // 理论不可达（cu 的每条边都由某帧取到）；保守用粗框
                    out.ok = true;
                    out.frames = coarse.frames;
                    out.union = cu;
                    out.exact = false;
                    return out;
                }

                // 精测顺序：粗框面积由大到小。框最大的那一帧最可能已经把画幅铺满，
                // 先测它才能让「并集不可能再扩大」尽早成立，排在后面的候选帧连渲染都省掉。
                // 顺序只决定先测哪一帧，不参与并集计算，所以对结果没有任何影响。
                var areas = {};
                for (var ka = 0; ka < cand.length; ka++) { areas[cand[ka]] = ac_boundsArea(coarse.frames[cand[ka]]); }
                cand.sort(function (x, y) { return areas[y] - areas[x]; });

                var refinedFlag = {};
                var rTimes = [];
                var rRois = [];
                var rIdx = [];
                var fu = null;
                // 先验帧已按全分辨率测过：直接当作已精测帧计入精确并集，不再重复测一次
                if (probeIdx >= 0) {
                    refinedFlag[probeIdx] = true;
                    out.frames[probeIdx] = probeBox;
                    fu = ac_unionBounds(fu, probeBox);
                }
                for (var k2 = 0; k2 < cand.length; k2++) {
                    if (refinedFlag[cand[k2]] === true) { continue; }
                    refinedFlag[cand[k2]] = true;
                    rIdx.push(cand[k2]);
                    rTimes.push(times[cand[k2]]);
                    // 该帧的粗框是真框的已证超集（每条边最多大 ds-1 像素）——作为 ROI
                    // 提示传给插件：全分辨率只渲染框内区域，结果与全帧渲染逐像素一致。
                    rRois.push(coarse.frames[cand[k2]]);
                }
                // 精测阶段用同一个 hook，但 phase="refine"：进度窗只更新文案、不推进进度条
                var refineHook = null;
                if (hook != null) {
                    refineHook = function (done, total, tv) { return hook(done, total, tv, "refine", 1); };
                }
                var fine = ac_measureFramesBackend(comp, rTimes, opts, cl, errs, refineHook, 1, rRois, poll);
                if (fine == null || fine.ok !== true) {
                    // 细化不可用：粗框是超集（最多多留 ds-1 像素），先用它，标近似
                    out.ok = true;
                    out.frames = coarse.frames;
                    out.union = cu;
                    out.exact = false;
                    if (fine != null && fine.why !== "") { out.why = qcT("细化失败：") + fine.why; }
                    return out;
                }
                out.canceled = out.canceled || (fine.canceled === true);
                out.failed = coarse.failed + fine.failed;
                if (fine.prunedN > 0) { out.prunedN += fine.prunedN; }
                // 精测实际渲染了几帧：插件在并集铺满画幅时会提前收工（剩下的候选帧不渲染），
                // 所以不能直接拿候选帧数当复测帧数报出去
                var fineN = (fine.scannedN != null && fine.scannedN > 0) ? fine.scannedN : rTimes.length;
                out.refineN = (fineN < rTimes.length) ? fineN : rTimes.length;

                for (var k3 = 0; k3 < fine.frames.length; k3++) {
                    var fb = fine.frames[k3];
                    if (fb == null) { continue; }
                    fu = ac_unionBounds(fu, fb);
                    // 顺手把精确框写回该帧（frames[] 里这一帧就带上精测结果，
                    // 报告里的逐帧明细与「当前时间那一帧」的取值都以它为准）
                    out.frames[rIdx[k3]] = fb;
                }
                if (fu == null) {
                    out.ok = true;
                    out.frames = coarse.frames;
                    out.union = cu;
                    out.exact = false;
                    return out;
                }
                // 精确并集已铺满画幅：真并集只可能是整幅 ⇒ 即使候选帧被采样过，这也是精确结果
                if (ac_boundsIsFull(fu, w, h)) {
                    out.ok = true;
                    out.union = fu;
                    out.exact = true;
                    out.saturated = true;
                    return out;
                }
                if (sampled) {
                    // 未被细化的帧：用粗框（超集）兜住，绝不裁掉内容
                    for (var k4 = 0; k4 < coarse.frames.length; k4++) {
                        if (refinedFlag[k4] === true) { continue; }
                        if (coarse.frames[k4] != null) { fu = ac_unionBounds(fu, coarse.frames[k4]); }
                    }
                }
                out.ok = true;
                out.union = fu;
                // 未采样时：细化帧的并集就是全时段精确并集（候选规则已保证），其余帧的真框
                // 都在各自粗框内、而粗框的每条边都由某个被细化帧取到 ⇒ 不需要也不应该再并粗框。
                return out;
            }

            // 粗扫/细化的一句话说明（写进报告）
            function ac_measureDesc(m, backendTxt) {
                var s = backendTxt;
                if (m == null) { return s; }
                if (m.ds > 1) {
                    // 整句写成模板：中文的「帧…帧）」语序与英文不同，按片段拼会在英文里错位
                    s += qcTf("；扫描精度 1/{0}（扫 {1} 帧 → 边界候选 {2} 帧按全分辨率复测 {3} 帧）",
                              [m.ds, m.coarseN, m.candidates, m.refineN]);
                    s += (m.exact === true) ? qcT("，结果与逐帧全分辨率测量逐像素一致") :
                        qcT("，候选过多已均匀采样，结果**近似**（误差上界 ") + (m.ds - 1) + qcT(" 像素，偏向多留）");
                } else {
                    s += qcT("；扫描精度 1（逐帧全分辨率）");
                }
                if (m.saturated === true) {
                    s += (m.coarseN > 0)
                        ? (qcT("；内容已铺满画幅（第 ") + ((m.scannedN > 0) ? m.scannedN : 1) +
                           qcT(" 帧即判定边界不可能再扩大），剩余帧未扫描"))
                        : qcT("；首帧（全分辨率）即测出内容已铺满画幅，未做逐帧扫描");
                }
                if (m.prunedN > 0) {
                    s += qcT("；其中 ") + m.prunedN + qcT(" 帧的边界已在已知并集内，未渲染即作答（结果不受影响）");
                }
                if (m.why !== "") { s += qcT("；") + m.why; }
                return s;
            }

            var AC_CROP_SCENE_COMMENT = "QuickComp 3D Scene";

            function ac_layerIs3D(layer) {
                return layer.threeDLayer === true ||
                    (layer.matchName === "ADBE Text Layer" && layer.threeDPerChar === true);
            }

            // 折叠的预合成也能把 3D 内容带进本合成的相机空间。普通预合成已经由 AE 投影成 2D。
            function ac_has3DScene(comp) {
                var pending = [comp], seen = {};
                while (pending.length > 0) {
                    var item = pending.pop();
                    if (seen[item.id]) { continue; }
                    seen[item.id] = true;
                    for (var i = 1; i <= item.numLayers; i++) {
                        var layer = item.layer(i);
                        var mn = layer.matchName;
                        if (mn === "ADBE Camera Layer" || mn === "ADBE Light Layer" || ac_layerIs3D(layer)) {
                            return true;
                        }
                        if (mn === "ADBE AV Layer" && layer.collapseTransformation === true &&
                            layer.source instanceof CompItem) { pending.push(layer.source); }
                    }
                }
                return false;
            }

            // 如果父合成的相机直接参与投影，将场景封装成 2D 会改变父合成的画面。
            function ac_hasCollapsedRef(comp) {
                var parents = comp.usedIn;
                for (var i = 0; i < parents.length; i++) {
                    var parent = parents[i];
                    for (var j = 1; j <= parent.numLayers; j++) {
                        var layer = parent.layer(j);
                        if (layer.matchName === "ADBE AV Layer" && layer.collapseTransformation === true &&
                            layer.source instanceof CompItem && layer.source.id === comp.id) { return true; }
                    }
                }
                return false;
            }

            // 画幅变化会改变默认相机和投影中心。让 AE 在原画幅内渲染整个场景，
            // 再由原生裁剪平移外层的 2D 预合成。一起移动所有图层才能保留它们之间的渲染关系。
            function ac_precomposeCropScene(comp) {
                var indices = [], locked = [];
                var scene = null;
                var name = tcd_uniqueItemName(qcTf("{0} 3D 场景", [comp.name]), null);
                try {
                    for (var i = 1; i <= comp.numLayers; i++) {
                        var layer = comp.layer(i);
                        indices.push(i);
                        if (layer.locked) {
                            locked.push(i);
                            layer.locked = false;
                        }
                    }
                    scene = comp.layers.precompose(indices, name, true);
                } finally {
                    var owner = scene || comp;
                    for (var j = 0; j < locked.length; j++) { owner.layer(locked[j]).locked = true; }
                }
                scene.parentFolder = comp.parentFolder;
                scene.comment = AC_CROP_SCENE_COMMENT;
                scene.selected = false;
                if (scene.renderer !== comp.renderer) { scene.renderer = comp.renderer; }
                if (scene.duration !== comp.duration) { scene.duration = comp.duration; }
                scene.frameBlending = comp.frameBlending;
                scene.motionBlur = comp.motionBlur;
                scene.shutterAngle = comp.shutterAngle;
                scene.shutterPhase = comp.shutterPhase;
                scene.motionBlurSamplesPerFrame = comp.motionBlurSamplesPerFrame;
                scene.motionBlurAdaptiveSampleLimit = comp.motionBlurAdaptiveSampleLimit;

                var wrapper = comp.layer(1);
                wrapper.selected = false;
                wrapper.threeDLayer = false;
                wrapper.collapseTransformation = false;
                wrapper.startTime = 0;
                wrapper.inPoint = 0;
                wrapper.outPoint = comp.duration;
                return scene;
            }

            // 三种裁剪共用原生改尺寸、平移和嵌套引用校正。
            function ac_cropCompNative(comp, l, t, r, b, pad, errs, tS, syncNested) {
                // 注意：这个对象里**不要**用 `native` 当键 —— 它是 ES3 的保留字
                // （future reserved word），ExtendScript 会把对象字面量的键当 Identifier 校验，
                // 直接报「无法执行脚本。非法使用保留字」。Node/V8 非严格模式接受它，
                // 所以只有 ExtendScript 会拦住 —— 这类键必须逐个避开。
                var res = { ok: false, stateChanged: false, why: "" };
                var w0 = 0, h0 = 0;
                try { w0 = comp.width; h0 = comp.height; } catch (e0) { res.why = qcT("读不到合成尺寸"); return res; }

                var det = ac_pluginDetect();
                if (det.ok !== true) { res.why = det.why; return res; }

                l = Math.round(l); t = Math.round(t); r = Math.round(r); b = Math.round(b);
                pad = Math.max(0, Math.round(pad));
                var crop3D = ac_has3DScene(comp);
                if (crop3D) {
                    var width = r - l + 1 + 2 * pad;
                    var height = b - t + 1 + 2 * pad;
                    if (!(r >= l && b >= t && width <= 30000 && height <= 30000)) {
                        res.why = qcT("裁剪尺寸无效或超出 30000 像素");
                        return res;
                    }
                    if (width === w0 && height === h0 && l === pad && t === pad) {
                        return {
                            ok: true, stateChanged: false, oldW: w0, oldH: h0, w: w0, h: h0,
                            dx: 0, dy: 0, nullUsed: true, badLayers: []
                        };
                    }
                    if (ac_hasCollapsedRef(comp)) {
                        res.why = qcT("父合成对该 3D 场景启用了折叠变换");
                        return res;
                    }
                }

                var id = 0;
                try { id = comp.id; } catch (eId) { id = 0; }
                if (typeof id !== "number" || !isFinite(id) || id <= 0) { id = 0; }
                var nm = "";
                try { nm = comp.name; } catch (eNm) { nm = ""; }

                var nonce = ac_pluginNonce();
                var reqF = ac_pluginFilePath(AC_PLUGIN_REQ);
                var rspF = ac_pluginFilePath(AC_PLUGIN_RSP);
                var cancelF = ac_pluginFilePath(AC_PLUGIN_CANCEL);
                if (reqF == null || rspF == null) { res.why = qcT("无法构造 IPC 文件对象"); return res; }
                if (cancelF != null) { try { cancelF.remove(); } catch (eC) { } }

                var txt = "QCROP 1\n";
                txt += "nonce=" + nonce + "\n";
                txt += "op=crop\n";
                txt += "itemId=" + id + "\n";
                txt += "name=" + ac_pluginSanitize(nm) + "\n";
                txt += "l=" + l + "\n";
                txt += "t=" + t + "\n";
                txt += "r=" + r + "\n";
                txt += "b=" + b + "\n";
                txt += "pad=" + pad + "\n";
                txt += "syncNested=" + (syncNested === false ? "0" : "1") + "\n";

                try { rspF.remove(); } catch (eRm) { }
                if (!ac_pluginWriteFile(reqF, txt)) {
                    res.why = qcT("写 ") + AC_PLUGIN_REQ + qcT(" 失败（") + reqF.fsName + qcT("）");
                    return res;
                }
                if (crop3D) {
                    res.scene = ac_precomposeCropScene(comp);
                    res.stateChanged = true;
                }
                var call = ac_pluginExec(det.id);
                if (call.ok !== true) {
                    res.why = call.why;
                    ac_pluginDisable(qcT("app.executeCommand 失败：") + call.why);
                    return res;
                }
                var raw = ac_pluginAwaitResponse(rspF, nonce);
                if (raw == null) {
                    // 附带诊断 —— response.txt 是否存在、是不是上一轮残留，
                    // 一眼区分「命令根本没触发」与「插件写了但 nonce 对不上」。
                    res.why = qcT("插件没有应答（协议不匹配或命令未触发）");
                    var stale = ac_pluginReadFile(rspF);
                    if (stale != null && stale.length > 0) {
                        var mNonce = /(?:^|[\r\n])\s*nonce=([^\r\n]+)/.exec(stale);
                        res.why += qcT("；response.txt 里只有残留应答（其 nonce=") +
                            (mNonce ? mNonce[1] : qcT("无")) + qcT("，本次 nonce=") + nonce + qcT("）——命令很可能没被触发");
                    } else {
                        res.why += qcT("；response.txt 不存在——命令未触发或插件未能写盘");
                    }
                    ac_pluginDisable(res.why + qcT("（本会话内不再尝试插件后端）"));
                    return res;
                }
                var rp = ac_pluginParse(raw);
                if (rp == null) { res.why = qcT("插件应答无法解析"); ac_pluginDisable(res.why); return res; }

                // 保留脚本创建预合成的改动，同时合并插件的修改状态。应答键已转为小写。
                res.stateChanged = res.stateChanged || rp.kv["statechanged"] === "1";

                if (rp.kv["ok"] !== "1") {
                    res.why = qcT("插件报错") + (rp.kv["errtext"] ? qcT("：") + rp.kv["errtext"] : qcT("（err=") + rp.kv["err"] + qcT("）")) +
                        ac_pluginErrDetail(rp);
                    res.code = rp.kv["err"] || "";
                    return res;
                }

                // 应答键统一小写（解析器 lowercases 全部键，驼峰键读取永远落空）
                var nw = parseFloat(rp.kv["newwidth"]);
                var nh = parseFloat(rp.kv["newheight"]);
                if (!isFinite(nw) || !isFinite(nh) || nw < 1 || nh < 1) {
                    res.why = qcT("插件应答没有可用的新尺寸");
                    return res;
                }

                // 回读校验：合成尺寸是否真的变成了插件报的值
                var wNow = 0, hNow = 0;
                try { wNow = comp.width; hNow = comp.height; } catch (eR) { }
                if (Math.abs(wNow - nw) > 0.5 || Math.abs(hNow - nh) > 0.5) {
                    res.why = qcT("插件报告裁到 ") + nw + "×" + nh + qcT("，但回读合成是 ") + wNow + "×" + hNow +
                        qcT("（尺寸未生效或中途被改动）");
                    return res;
                }

                var movedN = parseInt(rp.kv["rootmoved"], 10);
                var rootN = parseInt(rp.kv["roottotal"], 10);
                var repairedN = parseInt(rp.kv["rootrepaired"], 10);
                var unverifiedN = parseInt(rp.kv["rootunverified"], 10);
                var lockedN = parseInt(rp.kv["lockedn"], 10);
                if (!isFinite(movedN)) { movedN = 0; }
                if (!isFinite(rootN)) { rootN = 0; }
                if (!isFinite(repairedN)) { repairedN = 0; }
                if (!isFinite(unverifiedN)) { unverifiedN = 0; }
                if (!isFinite(lockedN)) { lockedN = 0; }

                var refTotal = parseInt(rp.kv["reftotal"], 10);
                var refAnchorOk = parseInt(rp.kv["refanchorok"], 10);
                var refMaskTotal = parseInt(rp.kv["refmasktotal"], 10);
                var refMaskOk = parseInt(rp.kv["refmaskok"], 10);
                if (!isFinite(refTotal)) { refTotal = 0; }
                if (!isFinite(refAnchorOk)) { refAnchorOk = 0; }
                if (!isFinite(refMaskTotal)) { refMaskTotal = 0; }
                if (!isFinite(refMaskOk)) { refMaskOk = 0; }

                var exprNames = null;
                if (rp.kv["exprlayers"] != null && rp.kv["exprlayers"] !== "") {
                    exprNames = String(rp.kv["exprlayers"]).split(",");
                }

                // 未通过校验的根图层：合成一个"坏图层"清单，让调用方的
                // nothingMoved 判定（movedN===0 && badLayers.length>0）继续成立
                var badLayers = [];
                for (var bi = 0; bi < unverifiedN; bi++) { badLayers.push(qcT("根图层#") + (bi + 1)); }

                // 插件的 notes 里只挑真问题带进错误项（版本号那几行由 arrNotesToErrs 过滤掉）
                arrNotesToErrs(rp, errs);

                res.ok = true;
                res.w = nw; res.h = nh; res.oldW = w0; res.oldH = h0;
                res.dx = parseInt(rp.kv["shiftx"], 10); res.dy = parseInt(rp.kv["shifty"], 10);
                if (!isFinite(res.dx)) { res.dx = 0; }
                if (!isFinite(res.dy)) { res.dy = 0; }
                res.lockedN = lockedN;
                res.badLayers = badLayers;
                res.movedN = movedN;
                res.rootN = rootN;
                res.repairedN = repairedN;
                res.movedDx = res.dx;
                res.movedDy = res.dy;
                // 原生路径固定走空层法（AE 自己烘焙），所以 nullUsed 恒真
                res.nullUsed = true;
                res.nullWhy = "";
                res.nullParentedN = parseInt(rp.kv["rootparented"], 10);
                if (!isFinite(res.nullParentedN)) { res.nullParentedN = 0; }
                res.exprNames = exprNames;

                // 核对插件认到的「引用层」——插件报有引用层，而脚本在全工程里
                // 一个都找不到时，几乎可以断定插件把该合成自己的图层当成了引用层：
                // 那些图层会被写回「位置 = 裁前快照」并平移其遮罩 → 画面留在新画幅之外、
                // 遮罩与画面错位（画布尺寸正常，但蒙版位置错了、内容像被蒙版吃掉了）。
                // 这种情况必须弹窗（不是「成功但有提示」），因为画布已经不对了。
                if (refTotal > 0) {
                    var refCheck = ac_countRefLayers(comp);
                    if (refCheck.n === 0) {
                        res.suspectRefs = true;
                        errs.push(qcT("⚠ 插件报告「校正 ") + refTotal + qcT(" 个引用该合成的图层、同步 ") +
                            refMaskTotal + qcT(" 条遮罩」，但脚本在整个工程里找不到任何引用「") + nm + qcT("」的图层") +
                            qcT("——插件把该合成自己的图层当成了引用层：它们的「位置」被写回裁前值") +
                            qcT("（画面被留在新画幅外）、遮罩被整体平移（与画面错位）。") +
                            qcT("请用 Ctrl+Z 撤销，并把这份报告发回定位。"));
                    }
                }
                res.refs = (refTotal > 0) ? {
                    count: refAnchorOk, total: refTotal,
                    masks: refMaskOk, maskTotal: refMaskTotal,
                    maskFail: refMaskTotal - refMaskOk, detail: ""
                } : null;
                res.nativeLine = qcT("原生裁剪（QuickComp.aex v") + (det.ver || "?") + qcT("）：改尺寸 + 空层整体平移 + ") +
                    qcT("嵌套引用锚点/位置/遮罩重投影全部由 AEGP 在 AE 进程内一次完成");
                return res;
            }

            // ---------- 「扩展」= 预扫描趟 ----------
            // 不是「给内容框再加一圈留白」（那是「边距」），而是：先把画幅四周各外扩 E 像素、
            // 内容整体平移 (+E,+E)，让**画幅外 E 像素内原本被裁掉的内容**进入画幅参与内容判定；
            // 随后正式裁剪再收紧到「内容外接框 + 边距」。画幅外没有内容时，这一步会被正式裁剪
            // 完全吸收（最终尺寸与不勾选时一致）。
            // 实现上就是一次「内容框 = 整幅 ±E、留白 = 0」的裁剪（同一套空层法平移 + 嵌套引用校正）。
            // 递归裁剪把这一步提成了**独立的第一趟**（先整批统一扩展、再逐个裁剪，见
            // ac_expandStepRecursive / ac_startRecursiveCrop）；单帧、全片这些单批路径仍在
            // 取样之前现场调它一次。
            // 返回 null 表示没有扩展（也包含插件没做完的情况）。
            function ac_expandCanvas(comp, E, errs, tS, syncNested) {
                if (!(E > 0)) { return null; }
                // 扩大外层 2D 画幅无法显示 3D 相机原画幅以外的内容。
                if (ac_has3DScene(comp)) {
                    errs.push(qcT("3D 场景已跳过「扩展」"));
                    return null;
                }
                var w = 0, h = 0;
                try { w = comp.width; h = comp.height; } catch (e0) { return null; }
                if (!(w > 0 && h > 0)) { return null; }
                if (w + E * 2 > 30000 || h + E * 2 > 30000) {
                    errs.push(comp.name + qcT("：扩展 ") + E + qcT(" 像素后超出合成尺寸上限 30000，已忽略「扩展」"));
                    return null;
                }
                var r = ac_cropComp(comp, -E, -E, w + E - 1, h + E - 1, 0, errs, tS, syncNested);
                // 插件没做完时不能当「扩展成功」上报：那份结果的 w/h 是 0，报告里会写出
                // 「画幅先扩到 0×0」。失败原因已经由 ac_cropComp 塞进 errs，这里只把结果
                // 收敛成「没有扩展」。
                if (r == null || r.aborted === true) { return null; }
                return r;
            }

            // 平移机制报告行（三种动作共用）：空层法 / 位移为 0 / 回退逐层写位置
            function ac_shiftLine(res) {
                if (res.scene != null) { return qcTf("3D 场景保留在预合成「{0}」", [res.scene.name]); }
                var s;
                if (res.nullUsed === true && res.dx === 0 && res.dy === 0) {
                    return qcT("场景无需平移：内容已在留白位上（位移 0）") + ((res.nativeLine != null) ? qcT("｜") + res.nativeLine : "");
                }
                if (res.nullUsed === true) {
                    if (res.nativeLine != null) {
                        // 原生裁剪：位移由宿主删空层时的父级烘焙完成，插件不再逐个回读 ——
                        // movedN 是「挂上临时空层即随平移」的计数，不是回读测量值
                        s = qcT("场景整体平移：") + res.nativeLine + " —— " + res.nullParentedN + "/" + res.rootN +
                            qcT(" 个根图层挂到临时空层、空层偏移 (") + res.dx + "," + res.dy +
                            qcT(")、删空层后由宿主把位移烘焙进各图层（插件按「挂上即随平移」计 ") +
                            res.movedN + "/" + res.rootN + qcT(" 个，未挂上的见错误项）");
                    } else {
                        s = qcT("场景整体平移：空层法 —— ") + res.nullParentedN + "/" + res.rootN +
                            qcT(" 个根图层挂到临时空层「") + AC_NULL_NAME + qcT("」、空层偏移 (") + res.dx + "," + res.dy +
                            qcT(")、删空层后由宿主把位移烘焙进各图层；回读校验 ") + res.movedN + "/" + res.rootN + qcT(" 个生效");
                    }
                } else {
                    s = qcT("场景整体平移：回退逐层写位置（空层法不可用：") + res.nullWhy + qcT("），位移 (") + res.dx + "," + res.dy +
                        qcT(")，回读校验 ") + res.movedN + "/" + res.rootN + qcT(" 个生效");
                }
                if (res.repairedN > 0) { s += qcT("，其中 ") + res.repairedN + qcT(" 个由兜底回写补齐"); }
                return s;
            }

            // 位置带表达式的根图层提示（空层法把位移加在父级上，删空层时写不进表达式）
            function ac_exprLine(res) {
                if (res.exprNames == null || res.exprNames.length === 0) { return ""; }
                return qcT("位置带表达式的根图层 ") + res.exprNames.length + qcT(" 个（") +
                    res.exprNames.slice(0, 3).join(qcT("、")) + (res.exprNames.length > 3 ? " …" : "") +
                    qcT("）：位移加在父级空层上、删空层后写入的是基础值，表达式不基于 value 时画面不会移动，请复核");
            }
            // l/t/r/b 为内容框（含端点像素），pad 为四周留白；tS 为采样时间；syncNested 保留参数
            // 仅为兼容调用方（插件总是做引用层重投影——重投影是裁剪流程的第 10 步）。
            // ⚠ **裁剪只走插件**：插件成功 → 返回结果；插件失败 → 直接报失败（合成未被改动，可重试）。
            // 脚本侧逐图层写属性 / 回读 / 兜底那套实现已整体删除（复杂合成上很慢，且失败时会再跑一遍，
            // 表现为「等很久然后提示用的是脚本裁切」）。
            function ac_cropComp(comp, l, t, r, b, pad, errs, tS, syncNested) {
                var det = null;
                try { det = ac_pluginDetect(); } catch (eDet) { det = null; }
                if (det == null || det.ok !== true) {
                    errs.push(qcT("裁剪必须用插件完成，但插件不可用") +
                        ((det != null && det.why) ? qcT("：") + det.why : "") +
                        qcT("。安装 QuickComp.aex 并重启 AE 后重试。"));
                    return {
                        aborted: true, stateChanged: false,
                        w: 0, h: 0, oldW: comp.width, oldH: comp.height,
                        dx: 0, dy: 0, lockedN: 0, badLayers: [], movedN: 0, rootN: 0,
                        repairedN: 0, movedDx: 0, movedDy: 0,
                        nullUsed: true, nullWhy: "", nullParentedN: 0,
                        exprNames: null, refs: null
                    };
                }

                var nat = null;
                try { nat = ac_cropCompNative(comp, l, t, r, b, pad, errs, tS, syncNested); }
                catch (eNat) {
                    nat = { ok: false, stateChanged: true, why: qcT("原生裁剪抛异常：") + eNat.toString() };
                }
                if (nat != null && nat.ok === true) { return nat; }

                // 插件没做完。stateChanged=1 表示它可能已经动过工程 —— 无论哪种情况都**不再**
                // 走脚本裁剪：那正是「裁两次」的来源，也是用户看到的长时间等待。
                errs.push(qcT("原生裁剪未完成（") + ((nat != null && nat.why) ? nat.why : qcT("原因未知")) + qcT("）。") +
                    ((nat != null && nat.stateChanged === true)
                        ? qcT("合成可能已改动，请先按 Ctrl+Z 撤销。")
                        : qcT("合成未被改动，可直接重试。")));
                return {
                    aborted: true,
                    stateChanged: (nat != null && nat.stateChanged === true),
                    w: 0, h: 0, oldW: comp.width, oldH: comp.height,
                    dx: 0, dy: 0, lockedN: 0, badLayers: [], movedN: 0, rootN: 0,
                    repairedN: 0, movedDx: 0, movedDy: 0,
                    nullUsed: true, nullWhy: "", nullParentedN: 0,
                    exprNames: null, refs: null
                };
            }

            // ---------- 动作一：单帧（裁剪合成） ----------
            // 单个合成：采样内容边界 → 裁剪；返回 { changed, line, problem, errs }
            // 测量方式优先「整幅渲染 alpha 分析」：临时外层合成里渲染目标合成、对最终画面
            // 扫 alpha——遮罩/混合模式/轨道遮罩/调整层/相机透视都按最终渲染
            // 生效；建不出临时合成或求值失败时回退「逐图层采样」（老机制）。
            // activeComp：ac_doCrop 在建临时合成前抓好的当前合成（临时合成的建/删可能扰动 activeItem）。
            // ---------------- 裁后：锚点居中 ----------------
            // 需求：「给裁剪合成加一个选项，勾选时在裁切后自动执行锚点居中，并且此选项仅在所选合成的
            // 锚点、旋转、缩放不存在动画时生效」。
            // 等价于 AE 的「图层 > 变换 > 将锚点居中到图层内容」，但由脚本自己算并同步位置：
            // 新锚点 = 内容外接框中心（sourceRectAtTime(t, true)，含形状层 extents）
            // 位置平移量 = R(Z 旋转) · (S(缩放) ⊙ (新锚点 − 旧锚点))
            // 推导：图层把源坐标 q 映射成 p + R·S·(q − a)；锚点换成 a′ 后要保持同一映射，
            // 只需 p′ = p + R·S·(a′ − a)——与既有「锚点补偿」是同一个式子。
            // 因此**旋转与缩放必须是静态数值**换算才精确；位置带动画没关系（每个关键帧一起平移即可），
            // 锚点带动画则没法只写一个值 —— 这就是本选项「仅在锚点 / 旋转 / 缩放无动画时生效」的原因。
            // 按要求逐层判定：不合格的图层单独跳过并写明原因，其余图层照做。

            // 属性是否「静态」：有键帧或启用表达式时 isTimeVarying 为 true
            function ac_propStatic(p) {
                if (p == null) { return true; }
                try { return (p.isTimeVarying !== true); } catch (e) { return false; }
            }

            // 属性值是否非 0（数组任一维、取不到当 0）
            function ac_propNonZero(tg, name) {
                var p = null;
                try { p = tg.property(name); } catch (e) { return false; }
                if (p == null) { return false; }
                try {
                    var v = p.value;
                    if (v instanceof Array) {
                        for (var i = 0; i < v.length; i++) { if (Math.abs(v[i]) > 1e-6) { return true; } }
                        return false;
                    }
                    return (Math.abs(v) > 1e-6);
                } catch (e2) { return false; }
            }

            // 位置属性清单：位置被「分离尺寸」时给出各分量属性（X/Y/Z），否则就是位置本身
            function ac_positionProps(tg, pos) {
                var out = [];
                if (pos == null) { return out; }
                var sep = false;
                try { sep = (pos.dimensionsSeparated === true); } catch (e) { sep = false; }
                if (!sep) { out.push(pos); return out; }
                for (var d = 0; d < 3; d++) {
                    var f = null;
                    try { f = tg.property("ADBE Position_" + d); } catch (e2) { f = null; }
                    if (f != null) { out.push(f); }
                }
                return out;
            }

            // 把一个数值 / 数组属性的全部取值整体加上 delta（静态值或所有关键帧）。
            // 带表达式时返回 false —— 写值不生效，改了锚点画面就会跑偏，宁可不做。
            function ac_offsetPropValues(prop, delta) {
                if (prop == null) { return false; }
                var isArr = (delta instanceof Array);
                function addOne(v) {
                    if (!isArr) { return v + delta; }
                    var out = [];
                    for (var i = 0; i < v.length; i++) { out.push(v[i] + (delta[i] || 0)); }
                    return out;
                }
                try { if (prop.expressionEnabled === true && String(prop.expression) !== "") { return false; } } catch (e0) { }
                var nk = 0;
                try { nk = prop.numKeys; } catch (e1) { nk = 0; }
                if (nk > 0) {
                    for (var k = 1; k <= nk; k++) {
                        var v = null;
                        try { v = prop.keyValue(k); } catch (eK) { return false; }
                        try { prop.setValueAtKey(k, addOne(v)); } catch (eS) { return false; }
                    }
                    return true;
                }
                try { prop.setValue(addOne(prop.value)); return true; } catch (eS2) { return false; }
            }

            // 能不能给这个图层做锚点居中：返回 null = 可以，否则返回跳过原因
            function ac_anchorSkipReason(L) {
                var tg = null;
                try { tg = L.property("ADBE Transform Group"); } catch (e0) { return qcT("取不到变换属性"); }
                if (tg == null) { return qcT("取不到变换属性"); }
                var ap = null, sc = null, rot = null, pos = null;
                try { ap = tg.property("ADBE Anchor Point"); } catch (e1) { }
                try { sc = tg.property("ADBE Scale"); } catch (e2) { }
                try { rot = tg.property("ADBE Rotate Z"); } catch (e3) { }
                try { pos = tg.property("ADBE Position"); } catch (e4) { }
                if (ap == null || sc == null || pos == null) { return qcT("取不到锚点 / 缩放 / 位置属性"); }
                if (!ac_propStatic(ap)) { return qcT("锚点有关键帧或表达式"); }
                if (!ac_propStatic(rot)) { return qcT("旋转有关键帧或表达式"); }
                if (!ac_propStatic(sc)) { return qcT("缩放有关键帧或表达式"); }
                try {
                    if (L.threeDLayer === true) {
                        if (ac_propNonZero(tg, "ADBE Rotate X") || ac_propNonZero(tg, "ADBE Rotate Y") ||
                            ac_propNonZero(tg, "ADBE Orientation")) {
                            return qcT("3D 图层的 X/Y 轴旋转或方向非 0（锚点补偿不再是 2D 平移）");
                        }
                    }
                } catch (e3d) { }
                try { if (L.autoOrient !== AutoOrientType.NO_AUTO_ORIENT) { return qcT("已开启自动定向（旋转由运动路径决定）"); } } catch (eAO) { }
                if (ac_propNonZero(tg, "ADBE Skew")) { return qcT("斜切非 0"); }
                var sVal = null, rz = 0;
                try { sVal = sc.value; } catch (e5) { return qcT("读不到缩放数值"); }
                try { rz = (rot != null) ? rot.value : 0; } catch (e6) { rz = 0; }
                var nonUniform = (sVal instanceof Array) && (Math.abs(sVal[0] - sVal[1]) > 1e-6);
                if (nonUniform && Math.abs(rz) > 1e-6) { return qcT("非等比缩放 + 旋转（单一平移无法精确补偿）"); }
                var posProps = ac_positionProps(tg, pos);
                if (posProps.length === 0) { return qcT("取不到位置属性"); }
                for (var i = 0; i < posProps.length; i++) {
                    var pp = posProps[i];
                    try {
                        if (pp.expressionEnabled === true && String(pp.expression) !== "") { return qcT("位置带表达式"); }
                    } catch (e7) { }
                }
                // 锁定图层不在这里拦：与裁剪本身一样**临时解锁 → 居中 → 锁回**，
                // 否则锁着的 UI 合成会整批跳过、看起来像「功能没生效」
                return null;
            }

            // 给一个图层做锚点居中：返回 { ok:true, already?:true } / { ok:false, skip:true, why } / { ok:false, why }
            // mode："content" = 锚点移到图层内容中心；"comp" = 锚点移到画幅中心
            function ac_centerOneAnchor(L, t, mode, comp) {
                var tg = null;
                try { tg = L.property("ADBE Transform Group"); } catch (e0) { return { ok: false, why: qcT("取不到变换属性") }; }
                var ap = null, sc = null, rot = null, pos = null;
                try { ap = tg.property("ADBE Anchor Point"); } catch (e1) { }
                try { sc = tg.property("ADBE Scale"); } catch (e2) { }
                try { rot = tg.property("ADBE Rotate Z"); } catch (e3) { }
                try { pos = tg.property("ADBE Position"); } catch (e4) { }
                if (ap == null || sc == null || pos == null) { return { ok: false, why: qcT("取不到锚点 / 缩放 / 位置属性") }; }

                var a0 = null;
                try { a0 = ap.value; } catch (e7) { return { ok: false, why: qcT("读不到锚点数值") }; }
                if (!(a0 instanceof Array) || a0.length < 2) { return { ok: false, why: qcT("锚点数值格式异常") }; }

                var na = null;
                if (mode === "comp") {
                    // 画幅中心 → 图层空间（compPointToSource 走宿主自己的完整变换链，含父级与 3D）。
                    // 「画幅」取这个图层**自己所在的合成**（引用层在父合成里，不是被裁的那个）
                    var hostComp = null;
                    try { hostComp = L.containingComp; } catch (eHC) { hostComp = null; }
                    if (hostComp == null) { hostComp = comp; }
                    if (hostComp == null) { return { ok: false, skip: true, why: qcT("取不到图层所在的合成（无法算画幅中心）") }; }
                    var cw = 0, ch = 0;
                    try { cw = hostComp.width; ch = hostComp.height; } catch (eCW) { return { ok: false, skip: true, why: qcT("读不到合成尺寸") }; }
                    var sp = null;
                    try { sp = L.compPointToSource([cw / 2, ch / 2]); } catch (eCPS) { sp = null; }
                    if (sp == null) { return { ok: false, skip: true, why: qcT("宿主不支持 compPointToSource（画幅中心口径不可用）") }; }
                    if (!(sp instanceof Array) || sp.length < 2) { return { ok: false, skip: true, why: qcT("画幅中心的换算结果异常") }; }
                    na = [sp[0], sp[1]];
                } else {
                    // 口径「图层内容中心」：合成图层（预合成引用图层）就用**它引用的那个合成的新尺寸中心**——
                    // 裁完合成变小了，锚点还停在旧位置，这里把它挪回新内容的中心
                    var srcComp = null;
                    try { srcComp = L.source; } catch (eSC) { srcComp = null; }
                    if (srcComp != null && srcComp instanceof CompItem) {
                        var sw = 0, sh = 0;
                        try { sw = srcComp.width; sh = srcComp.height; } catch (eSW) { sw = 0; sh = 0; }
                        if (!(sw > 0) || !(sh > 0)) { return { ok: false, skip: true, why: qcT("读不到它引用的合成尺寸") }; }
                        na = [sw / 2, sh / 2];
                    } else {
                        var rect = null;
                        try { rect = L.sourceRectAtTime(t, true); } catch (e5) { rect = null; }
                        if (rect == null) { return { ok: false, skip: true, why: qcT("没有内容框（空层 / 相机 / 灯光）") }; }
                        var rw = 0, rh = 0, rl = 0, rt = 0;
                        try { rw = rect.width; rh = rect.height; rl = rect.left; rt = rect.top; }
                        catch (e6) { return { ok: false, skip: true, why: qcT("内容框读不到宽高") }; }
                        if (!(rw > 0) || !(rh > 0)) { return { ok: false, skip: true, why: qcT("内容框为空（宽或高为 0）") }; }
                        na = [rl + rw / 2, rt + rh / 2];
                    }
                }
                if (a0.length > 2) { na.push(a0[2]); } // 3D：Z 保持不动
                var dx = na[0] - a0[0], dy = na[1] - a0[1];
                if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) { return { ok: true, already: true }; }

                var sVal = null, rz = 0;
                try { sVal = sc.value; } catch (e8) { return { ok: false, why: qcT("读不到缩放数值") }; }
                try { rz = (rot != null) ? rot.value : 0; } catch (e9) { rz = 0; }
                var sx = (sVal instanceof Array) ? (sVal[0] / 100) : 1;
                var sy = (sVal instanceof Array) ? (sVal[1] / 100) : sx;
                var rad = rz * Math.PI / 180;
                var cc = Math.cos(rad), ss = Math.sin(rad);
                var shift = [cc * dx * sx - ss * dy * sy, ss * dx * sx + cc * dy * sy];

                // 先写位置（写不进去就整体放弃，锚点不动 → 画面一定没变），再写锚点
                var posProps = ac_positionProps(tg, pos);
                var sep = (posProps.length > 1);
                for (var k = 0; k < posProps.length; k++) {
                    if (sep && k > 1) { continue; } // Z 分量不受锚点 X/Y 变化影响
                    var delta = sep ? ((k === 0) ? shift[0] : shift[1]) : shift;
                    if (!ac_offsetPropValues(posProps[k], delta)) {
                        return { ok: false, why: qcT("位置写不进去（表达式或已锁定）") };
                    }
                }
                try { ap.setValue(na); } catch (eSet) { return { ok: false, why: qcT("锚点写不进去（已锁定）") }; }
                return { ok: true };
            }

            // 找出「以 comp 为源」的合成图层（= 引用被裁合成的那个合成图层）：
            // · active 里选中的优先 —— 用户说的「我选中的合成」就是时间轴上这个合成图层；
            // · 一个都没选中时退回项目里所有引用它的合成图层（与「同步嵌套引用」的口径一致）。
            function ac_refLayersOf(comp, active) {
                var sel = [];
                try {
                    if (active != null && active !== comp) {
                        var s = active.selectedLayers;
                        for (var i = 0; s != null && i < s.length; i++) {
                            var ssrc = null;
                            try { ssrc = s[i].source; } catch (e0) { ssrc = null; }
                            if (ssrc === comp) { sel.push(s[i]); }
                        }
                    }
                } catch (e1) { }
                if (sel.length > 0) { return { layers: sel, how: qcT("时间轴上选中的合成图层") }; }
                var all = [];
                try {
                    var items = app.project.items;
                    for (var k = 1; k <= items.length; k++) {
                        var it = items[k];
                        if (it == null || !(it instanceof CompItem)) { continue; }
                        if (it === comp) { continue; } // 它自己内部的图层不算引用
                        var nL = 0;
                        try { nL = it.numLayers; } catch (e2) { nL = 0; }
                        for (var li = 1; li <= nL; li++) {
                            var L = null, src = null;
                            try { L = it.layer(li); } catch (e3) { L = null; }
                            if (L == null) { continue; }
                            try { src = L.source; } catch (e4) { src = null; }
                            if (src === comp) { all.push(L); }
                        }
                    }
                } catch (e5) { }
                return { layers: all, how: qcT("项目里所有引用它的合成图层") };
            }

            // 裁后锚点居中（选项开启时）。返回要追加进报告的文本（"" = 没开这项）。
            // 处理对象是**引用被裁合成的合成图层**（时间轴上你选中的那个「合成」），
            // 被裁合成**内部**的图层一律不碰。
            // errs 只收「本来能做却没做成」的失败（跳过是预期行为，写进报告文本即可）。
            function ac_afterCropAnchor(comp, opts, t, errs, activeComp) {
                if (opts == null || opts.anchorCenter !== true) { return ""; }
                var refs = ac_refLayersOf(comp, activeComp);
                if (refs.layers.length === 0) {
                    return qcT("锚点居中：没有引用「") + comp.name + qcT("」的合成图层（它没被别的合成当素材用），没有可居中的对象");
                }
                var list = refs.layers;
                var mode = (opts.anchorMode === "comp") ? "comp" : "content";
                var modeTxt = (mode === "comp") ? qcT("合成中心") : qcT("图层内容中心");

                var done = 0, already = 0, skips = [], fails = [], unlocked = 0, doneNames = [];
                for (var i = 0; i < list.length; i++) {
                    var L = list[i];
                    if (L == null) { continue; }
                    var nm = "";
                    try { nm = L.name; } catch (eNm) { nm = qcT("图层 ") + (i + 1); }
                    var why = ac_anchorSkipReason(L);
                    if (why !== null) { skips.push(qcT("「") + nm + qcT("」") + why); continue; }
                    // 锁定图层：临时解锁再居中（与裁剪本身的做法一致），处理完锁回
                    var wasLocked = false;
                    try { wasLocked = (L.locked === true); } catch (eLk) { wasLocked = false; }
                    if (wasLocked) {
                        try { L.locked = false; unlocked++; } catch (eUl) { }
                    }
                    var r = null;
                    try { r = ac_centerOneAnchor(L, t, mode, comp); } catch (eC) { r = { ok: false, why: eC.toString() }; }
                    finally {
                        if (wasLocked) { try { L.locked = true; } catch (eRl) { } }
                    }
                    if (r == null) { continue; }
                    if (r.ok === true) {
                        if (r.already === true) { already++; } else { done++; if (doneNames.length < 5) { doneNames.push(nm); } }
                    } else if (r.skip === true) {
                        skips.push(qcT("「") + nm + qcT("」") + r.why); // 没内容可居中：跳过，不算失败
                    } else {
                        fails.push(qcT("「") + nm + qcT("」") + r.why);
                        if (errs != null) { errs.push(qcT("锚点居中失败：「") + nm + qcT("」") + r.why); }
                    }
                }

                var out = [];
                if (done > 0) {
                    out.push(qcT("锚点居中：") + done + qcT(" 个合成图层（") + refs.how + qcT("）的锚点移到") + modeTxt +
                        qcT("、位置同步平移（画面不动）—— ") + doneNames.join(qcT("、")) + (done > doneNames.length ? qcT(" 等") : ""));
                }
                if (already > 0) {
                    out.push(qcT("锚点居中：另有 ") + already + qcT(" 个合成图层的锚点本来就在") + modeTxt + qcT("（未改动）"));
                }
                if (unlocked > 0) {
                    out.push(qcT("锚点居中：临时解锁 ") + unlocked + qcT(" 个锁定图层参与处理（处理完已锁回）"));
                }
                if (fails.length > 0) {
                    out.push(qcT("锚点居中失败 ") + fails.length + qcT(" 个：") + fails.slice(0, 3).join(qcT("；")) +
                        (fails.length > 3 ? qcT("；…") : ""));
                }
                if (skips.length > 0) {
                    out.push(qcT("锚点居中跳过 ") + skips.length + qcT(" 个：") + skips.slice(0, 3).join(qcT("；")) +
                        (skips.length > 3 ? qcT("；…") : ""));
                }
                return out.join("\n");
            }

            // pre：递归裁剪走「先统一扩展、再统一裁剪」时，第一阶段留下的扩展结果
            //      { w0, h0, expRes, errs }；null = 没走过统一扩展，照旧在取样前现场扩。
            function ac_cropOneComp(comp, opts, sampleTime, activeComp, pre) {
                // problem = 这条路不是预期路径／有告警（只写进报告）；fail = 真失败，必须弹窗。
                // 分工：裁剪成功（哪怕走了回退、跳过了图层、尺寸本来就没变化）不再弹窗；
                // 只有「合成被改动过却没做完」「画面/父合成没到位」「根本没裁成」才算 fail。
                var out = { changed: false, line: "", problem: false, fail: false, errs: [] };
                var w = 0, h = 0;
                try { w = comp.width; h = comp.height; } catch (e0) {
                    out.line = qcT("读取合成尺寸失败");
                    out.fail = true;
                    out.problem = true;
                    return out;
                }
                var w0 = w, h0 = h; // 「扩展」前的原始尺寸（报告与「尺寸是否变化」用）
                // 采样时间：优先用「经引用图层时间映射换算出的源时间」（用户在父合成里正看到的这一帧）；
                // 没有引用关系时才回退 comp.time（当前打开的合成自身的时间）
                var t = ac_cropSampleTime(comp, sampleTime);

                // ---- 「扩展」预扩画幅----
                // 必须在取样之前做：把画幅四周各外扩 N 像素、内容整体平移 (+N,+N)，
                // 让画幅外 N 像素内原本被裁掉的内容进入画幅、参与后面的内容边界判定；
                // 正式裁剪（下面那次）再收紧到「内容外接框 + 边距」，画幅外没内容时影响被完全吸收。
                // 递归裁剪已经整批统一扩过（pre），这里就只把当时的原始尺寸与结果取回来。
                var expRes = null;
                if (pre != null) {
                    w0 = pre.w0;
                    h0 = pre.h0;
                    expRes = (pre.expRes != null) ? pre.expRes : null;
                    if (pre.errs != null) {
                        for (var pre1 = 0; pre1 < pre.errs.length; pre1++) { out.errs.push(pre.errs[pre1]); }
                    }
                } else if (opts.exp > 0) {
                    expRes = ac_expandCanvas(comp, opts.exp, out.errs, t, opts.syncNested);
                    // 扩展失败时插件也可能已经动过画幅，一律回读当前尺寸
                    try { w = comp.width; h = comp.height; } catch (eEX) { }
                }

                var layerCount = comp.numLayers;
                var cl = ac_compLayers(comp, activeComp);
                if (cl.layers.length === 0) {
                    out.line = comp.name + qcT("：合成里没有图层");
                    out.fail = true;
                    out.problem = true;
                    return out;
                }

                var union = null, skipped = [], names = [];
                var hideFail = 0;

                // 图层名单与跳过原因（两种模式都收集，用于报告；整幅渲染里关闭显示/区间外的
                // 图层本来就不会出现在画面里，这里只是明示出来）
                for (var i = 0; i < cl.layers.length; i++) {
                    var nm0 = "";
                    try { nm0 = cl.layers[i].name; } catch (eN0) { nm0 = qcT("图层 ") + (i + 1); }
                    names.push(nm0);
                    var why0 = ac_skipReason(cl.layers[i], t);
                    if (why0 != null) { skipped.push(nm0 + qcT("（") + why0 + qcT("）")); }
                }

                // ---- 首选一：像素级 alpha 扫描（只走配套插件）----
                // 渲染当前帧 → 逐像素判定 alpha > 0 → 外接框，像素级精确；插件后端省掉 PNG 编码/落盘/
                // PowerShell/解码。「配套插件」「像素级扫描」两个勾选已移除，所以这里不再有开关。
                var measureTxt = "";
                var pb = ac_measureFrameAny(comp, t, opts, cl, out.errs);
                if (pb.ok === true) {
                    union = pb.bounds; // null = 画面全透明（有效结果）
                    hideFail = pb.hideFail;
                    measureTxt = qcT("像素级 alpha 扫描（配套插件 QuickComp.aex：") +
                        qcT("AEGP 渲染帧 → 直接读渲染缓冲的 alpha 平面；无 PNG 编码/落盘/PowerShell/解码。") +
                        qcT("遮罩/混合模式/轨道遮罩/调整层/相机透视按最终画面生效）");
                } else {
                    // 只走插件：没测出来就报失败（回退会悄悄换一套口径与量级，
                    // 正是「有时 1 秒、有时 1 分钟」的来源）。此时合成**一点都没被改动**
                    //（测量只读），所以直接提示可重试。
                    out.line = comp.name + qcT("：测量失败 —— ") + ((pb.why !== "") ? pb.why : qcT("配套插件不可用")) +
                        qcT("\n 本版本只使用配套插件 QuickComp.aex 测量内容边界，不再回退 PNG 扫描 / 表达式取样：") +
                        qcT("请确认插件已装好并重启过 AE。合成未被改动，可直接重试。");
                    out.fail = true;
                    out.problem = true;
                    return out;
                }

                if (union == null) {
                    out.line = comp.name + qcT("：") + t.toFixed(3) + qcT(" 秒处没有可裁剪的内容（检查 ") + names.length + qcT(" 个图层）");
                    if (skipped.length > 0) {
                        out.line += qcT("\n 跳过 ") + skipped.length + qcT(" 个：") + skipped.slice(0, 4).join(qcT("、")) + (skipped.length > 4 ? " …" : "");
                    }
                    out.fail = true;
                    out.problem = true;
                    return out;
                }

                var pad = opts.pad; // 「扩展」不再是留白的一部分：它是画幅预扩（ac_expandCanvas）
                // 内容已占满整幅且不留白：裁剪的尺寸与位移都是 0，改尺寸与空层平移全是空操作 ——
                // 不碰合成（不留无意义的撤销点）。「锚点居中」是独立选项，照常执行。
                var noCrop = (pad === 0 && ac_boundsIsFull(union, w, h));
                var res = null;
                if (noCrop) {
                    out.changed = (w !== w0 || h !== h0);
                } else {
                    res = ac_cropComp(comp, union.l, union.t, union.r, union.b, pad, out.errs, t, opts.syncNested);
                    if (res.aborted === true) {
                        // 创建场景预合成后也可能失败，按修改状态提示是否需要撤销。
                        out.line = comp.name + (res.stateChanged === true
                            ? qcT("：裁剪未完成，合成可能已改动\n ")
                            : qcT("：原生裁剪未能完成（合成未被改动）\n ")) +
                            ((out.errs.length > 0) ? out.errs[out.errs.length - 1] : qcT("请用 Ctrl+Z 撤销后重试"));
                        out.fail = true;
                        out.problem = true;
                        return out;
                    }
                    out.changed = (res.w !== w0 || res.h !== h0);
                }

                // ---------- 嵌套引用校正结果（ac_cropComp 内部已完成 快照→改尺寸→绝对写入，推导 ②）----------
                var nothingMoved = (res != null && res.movedN === 0 && res.badLayers.length > 0);
                // 空操作那条：勾了「扩展」时画幅已经被扩展改过（也是真实改动），所以措辞要分开
                var noCropTxt = comp.name + qcT("：") + w + "×" + h + qcT(" 已被内容铺满") +
                    ((expRes != null) ? qcT("（「扩展」") + opts.exp + qcT(" 像素后）") : "") + qcT("，留白 0 → ") +
                    ((expRes != null) ? qcT("最终裁剪是空操作，这次画幅改动只来自「扩展」")
                                      : qcT("无需裁剪，合成未改动"));
                out.line = noCrop
                    ? (noCropTxt + qcT("（采样时间 ") + t.toFixed(3) + qcT(" 秒）"))
                    : (comp.name + " → " + res.w + "×" + res.h + qcT("（原 ") + w0 + "×" + h0 +
                       qcT("，内容框 ") + Math.round(union.r - union.l + 1) + "×" + Math.round(union.b - union.t + 1) +
                       qcT("，留白 ") + pad + qcT("，采样时间 ") + t.toFixed(3) + qcT(" 秒）"));
                if (expRes != null) {
                    out.line += qcT("\n 「扩展」") + opts.exp + qcT(" 像素：画幅先扩到 ") + expRes.w + "×" + expRes.h +
                        qcT(" 再找内容（原本画幅外 ") + opts.exp + qcT(" 像素内的内容已纳入边界）");
                }
                if (res != null) {
                    out.line += "\n " + ac_shiftLine(res);
                    if (res.suspectRefs === true) { out.fail = true; out.problem = true; } // 插件把合成自己的图层当引用层：画布已经不对，必须弹窗
                    if (res.nullUsed !== true) { out.problem = true; } // 回退机制要提示（不是预期路径）
                    if (res.exprNames != null && res.exprNames.length > 0) {
                        out.line += "\n " + ac_exprLine(res);
                    }
                }
                if (measureTxt !== "") {
                    out.line += qcT("\n 测量：") + measureTxt;
                    if (hideFail > 0) {
                        out.line += "\n ⚠ " + hideFail + qcT(" 个未选图层无法临时隐藏，其内容仍计入了边界");
                        out.problem = true;
                    }
                }
                if (nothingMoved) {
                    out.line += qcT("\n ⚠ 根图层位置全部未按位移生效（见下方错误项）：嵌套引用已保持裁前数值（父合成画面不动），但合成内画面会有位移，请把上面的错误项发回给开发者定位");
                    out.fail = true;
                    out.problem = true;
                }
                if (res != null && res.refs != null && res.refs.total > 0) {
                    if (res.refs.count === res.refs.total) {
                        out.line += qcT("\n 已校正 ") + res.refs.count + qcT(" 个嵌套引用图层：锚点 = 裁前快照 + 内容位移、位置 = 裁前快照") +
                            (res.refs.masks > 0 ? qcT("、遮罩路径 ") + res.refs.masks + qcT(" 条同步平移") : "") +
                            qcT("（回读校验通过），父合成画面不位移");
                    } else {
                        out.line += qcT("\n ⚠ 嵌套引用校正 ") + res.refs.count + "/" + res.refs.total + qcT(" 个通过，未通过的见错误项");
                        out.fail = true;
                        out.problem = true;
                    }
                    if (res.refs.maskFail > 0) {
                        out.line += qcT("\n ⚠ 有 ") + res.refs.maskFail + "/" + res.refs.maskTotal + qcT(" 条遮罩路径未同步平移（见错误项）");
                        out.fail = true;
                        out.problem = true;
                    }
                    if (res.refs.detail !== "") { out.line += "\n " + res.refs.detail; }
                }
                if (res != null && res.lockedN > 0) {
                    out.line += qcT("\n 已临时解锁 ") + res.lockedN + qcT(" 个锁定图层参与平移（裁完保持锁定状态）");
                }
                if (!cl.usedSel) {
                    out.line += qcT("\n 按全部 ") + names.length + qcT(" 个图层计算");
                } else {
                    var other = layerCount - names.length;
                    if (other > 0) {
                        out.line += qcT("\n 只按所选 ") + names.length + qcT(" 个图层计算，另有 ") + other +
                            qcT(" 个未选图层，超出新画幅的部分会被裁掉（Ctrl+Z 可撤销）");
                    }
                }
                if (skipped.length > 0) {
                    out.line += qcT("\n 跳过 ") + skipped.length + qcT(" 个图层：") + skipped.slice(0, 4).join(qcT("、")) + (skipped.length > 4 ? " …" : "");
                    out.problem = true;
                }
                if (out.errs.length > 0) {
                    out.line += qcT("\n 有 ") + out.errs.length + qcT(" 项未能按预期处理：") + out.errs.slice(0, 4).join(qcT("；"));
                    out.problem = true;
                }
                if (!noCrop && !out.changed) {
                    if (res.dx !== 0 || res.dy !== 0) {
                        out.line += qcT("\n 尺寸未变化：内容宽高已占满画幅，仅内容位置平移到了留白处");
                    } else {
                        out.line += qcT("\n 尺寸未变化：内容已经占满该内容框对应的画幅");
                    }
                    out.problem = true;
                }
                // 偏差线索已由更早、更准的两处覆盖：插件回读每个根图层位置（ac_verifyRootShift /
                // ac_shiftLine），以及嵌套引用校正的回读结果（res.refs）。
                // 裁后锚点居中：只动锚点与位置值，且保持画面不动
                var acAncLine = ac_afterCropAnchor(comp, opts, t, out.errs, activeComp);
                if (acAncLine !== "") { out.line += "\n " + acAncLine; }
                return out;
            }

            // 单帧裁剪的**执行体**：取目标 → 逐个裁 → 汇总文案，只**返回**结果，不弹窗、不写报告。
            // 汇报交给调用方：「单帧」按钮自己报一次（ac_doCrop）；「创建合成」按住 Alt 时把这份
            // 结果并进它那份报告，用户不必连着看两个窗口。
            // 返回 null = 当前没有可裁剪的目标（提示文案由调用方给，那边才知道是谁在要目标）。
            // 返回 { msg, fails, failLines }：msg = 完整明细（写报告/并进别的报告），
            // failLines = 只列失败项的短文案（弹窗用）。
            function ac_cropOnce() {
                var tgt = ac_targetComps();
                if (tgt.items.length === 0) {
                    return null;
                }
                // 设置现在住在「选项」窗口里：先确保它存在再读控件——
                // 用户可能从没打开过「选项」，此时窗口按需重建，控件值由 app.settings 恢复
                ensureOptDlg();
                var opts = ac_readOpts();
                tcd_savePrefs();

                // 在建任何临时渲染取样合成**之前**抓一次当前合成：临时合成随建随删可能扰动
                // app.project.activeItem（read-only，无法恢复），批量时后续合成判「是否当前打开」
                // 必须用这份快照（ac_compLayers 的 activeComp 参数）
                var activeAtStart = ac_currentComp();

                // 上一轮可能留下的进度窗（脚本被 Esc 中止 / 收尾没走到）先关掉
                qc_progCloseStale();

                var lines = [], failLines = [], fails = 0, changed = 0;
                app.beginUndoGroup(qcT("裁剪合成：单帧"));
                for (var i = 0; i < tgt.items.length; i++) {
                    var r = null;
                    try { r = ac_cropOneComp(tgt.items[i].comp, opts, tgt.items[i].time, activeAtStart); }
                    catch (eOne) { r = { changed: false, line: qcT("处理失败：") + eOne.message, problem: true, fail: true }; }
                    if (r != null && r.line !== "") {
                        lines.push(r.line);
                        // 弹窗只报失败项：哪条合成 + 失败原因（取 ⚠ 那条或首行）
                        if (r.fail === true) { failLines.push(qc_failReason(r.line)); }
                    }
                    if (r != null && r.fail === true) { fails++; }
                    if (r != null && r.changed === true) { changed++; }
                }
                app.endUndoGroup();

                var msg = qcT("单帧（v") + tcd_version + qcT("）：处理 ") + tgt.items.length + qcT(" 个合成，其中 ") + changed + qcT(" 个尺寸有变化");
                if (tgt.how === "active") {
                    msg += qcT("\n（未选中合成，按当前打开的合成处理；在项目面板里选中合成可批量裁剪）");
                }
                if (lines.length > 0) { msg += "\n" + lines.join("\n"); }
                return { msg: msg, fails: fails, failLines: failLines };
            }

            // 「单帧」按钮：没有目标就提示怎么选，有目标就按「失败才弹窗」的老规矩汇报
            function ac_doCrop() {
                var r = ac_cropOnce();
                if (r == null) {
                    qc_alert(qcT("请先选中要裁剪的合成：\n\n· 在时间轴里选中合成图层 → 裁它引用的嵌套合成\n· 或在项目面板里选中合成"));
                    return;
                }
                qc_report(r.msg, r.fails > 0, qc_failAlert(qcT("单帧"), r.fails, r.failLines));
            }

            // ---------- 快速放大：把画幅四周各外扩 N 像素 ----------
            // 目标与裁剪共用一套取值约定（ac_targetComps）：
            // ① 时间轴里选中的合成图层 → 它引用的嵌套合成；② 项目面板里选中的合成；
            // ③ 都没有时才用当前打开的合成。
            // 复用「扩展」那条路：一次「内容框 = 整幅 ±N、留白 0」的裁剪，画幅四周各外扩 N 像素、
            // 内容整体平移 (+N,+N)，画幅外 N 像素内原本被挡掉的内容随之进入画幅。
            // 单个合成：返回 { changed, fail, line }。px 与「扩展」的 E 同义（四周各自外扩的像素数）。
            function ac_quickEnlargeOne(comp, px, sampleTime, syncNested) {
                var out = { changed: false, fail: false, line: "" };
                var w0 = 0, h0 = 0;
                try { w0 = comp.width; h0 = comp.height; } catch (e0) {
                    out.line = comp.name + qcT("：") + qcT("读取合成尺寸失败");
                    out.fail = true;
                    return out;
                }
                var t = ac_cropSampleTime(comp, sampleTime);
                var errs = [];
                var res = null;
                try { res = ac_expandCanvas(comp, px, errs, t, syncNested); } catch (eExp) {
                    errs.push(qcT("扩展抛异常：") + eExp.toString());
                }
                // 扩展失败时插件也可能已经动过画幅：一律回读当前尺寸来判定结果
                var w = w0, h = h0;
                try { w = comp.width; h = comp.height; } catch (eRead) { }
                if (w !== w0 || h !== h0) {
                    out.changed = true;
                    out.line = qcTf("{0} → {1}×{2}（原 {3}×{4}，四周各 +{5} 像素）",
                        [comp.name, w, h, w0, h0, px]);
                    if (res != null) {
                        if (res.refs != null && res.refs.total > 0) {
                            if (res.refs.count === res.refs.total) {
                                out.line += qcT("\n 已校正 ") + res.refs.count + qcT(" 个嵌套引用图层：锚点 = 裁前快照 + 内容位移、位置 = 裁前快照") +
                                    ((res.refs.masks > 0) ? qcT("、遮罩路径 ") + res.refs.masks + qcT(" 条同步平移") : "") +
                                    qcT("（回读校验通过），父合成画面不位移");
                            } else {
                                out.line += qcT("\n ⚠ 嵌套引用校正 ") + res.refs.count + "/" + res.refs.total + qcT(" 个通过，未通过的见错误项");
                                out.fail = true;
                            }
                            if (res.refs.maskFail > 0) {
                                out.line += qcT("\n ⚠ 有 ") + res.refs.maskFail + "/" + res.refs.maskTotal + qcT(" 条遮罩路径未同步平移（见错误项）");
                                out.fail = true;
                            }
                            if (res.refs.detail !== "") { out.line += "\n " + res.refs.detail; }
                        }
                        if (res.suspectRefs === true) {
                            out.line += qcT("\n ⚠ 引用层校验异常，画幅可能不对，请按 Ctrl+Z 撤销");
                            out.fail = true;
                        }
                        if (res.lockedN > 0) {
                            out.line += qcT("\n 已临时解锁 ") + res.lockedN + qcT(" 个锁定图层参与平移（处理后保持锁定状态）");
                        }
                    }
                } else {
                    out.line = qcTf("{0}：未放大（画幅保持 {1}×{2}）", [comp.name, w0, h0]);
                    out.fail = true;
                }
                if (errs.length > 0) {
                    out.line += qcT("\n 有 ") + errs.length + qcT(" 项未能按预期处理：") + errs.slice(0, 4).join(qcT("；"));
                    if (!out.changed) { out.fail = true; }
                }
                return out;
            }

            // 「快速放大」按钮：读选项里的像素数 → 逐个外扩 → 只报失败（成功写报告文件）。
            function ac_doQuickEnlarge() {
                ensureOptDlg();
                var opts = ac_readOpts();
                tcd_savePrefs();
                var px = opts.quick;
                if (!(px > 0)) {
                    qc_alert(qcT("「快速放大」的像素数必须大于 0：请在「选项 · 裁剪合成」里填写（默认 100）。"));
                    return;
                }
                var tgt = ac_targetComps();
                if (tgt.items.length === 0) {
                    qc_alert(qcT("请先打开一个合成，或在项目面板里选中合成"));
                    return;
                }
                var lines = [], failLines = [], fails = 0, changed = 0;
                var undoOpen = false;
                try { app.beginUndoGroup(qcT("快速放大")); undoOpen = true; } catch (eUndo) { }
                try {
                    for (var i = 0; i < tgt.items.length; i++) {
                        var r = null;
                        try {
                            r = ac_quickEnlargeOne(tgt.items[i].comp, px, tgt.items[i].time, opts.syncNested);
                        } catch (eOne) {
                            r = { changed: false, fail: true, line: tgt.items[i].comp.name + qcT("：") + qcT("处理失败：") + eOne.toString() };
                        }
                        if (r.line !== "") {
                            lines.push(r.line);
                            if (r.fail === true) { failLines.push(qc_failReason(r.line)); }
                        }
                        if (r.fail === true) { fails++; }
                        if (r.changed === true) { changed++; }
                    }
                } finally {
                    if (undoOpen === true) { try { app.endUndoGroup(); } catch (eUndo2) { } }
                }
                var msg = qcT("快速放大（v") + tcd_version + qcT("）：处理 ") + tgt.items.length +
                    qcT(" 个合成，其中 ") + changed + qcT(" 个尺寸有变化");
                if (tgt.how === "active") {
                    msg += qcT("\n（未选中合成图层，按当前打开的合成处理；在时间轴里选中合成图层可放大它引用的子合成）");
                }
                if (lines.length > 0) { msg += "\n" + lines.join("\n"); }
                qc_report(msg, fails > 0, qc_failAlert(qcT("快速放大"), fails, failLines));
            }

            // ---------- 动作二：全片（全量裁切，Full Crop） ----------
            // 逐帧整幅渲染分析整个时段，取内容外接框的全时段并集，把合成尺寸裁到该并集——
            // 保证整个合成时段内任何时刻的内容都不被截断（与「单帧」同一套平移/嵌套引用校正）。
            // ---------- 全片裁切的进度窗：整批共用一个，由 ac_doFullCrop 建 / 关 ----------
            // 生命周期覆盖「逐帧扫描 → 原生裁剪 → 收尾」，所以进度条到 100% 的那一刻正好是
            // 裁剪真正做完的时候（要的语义：裁剪完成时到 100% 再自动关闭）。
            // 以前窗口是逐合成建、扫描一结束就关：大合成上进度条停在不到 100% 就消失，
            // 而剩下的原生裁剪还在跑；反过来窗口也可能在扫描期间一直挂着不动，看着就是「关不掉」。
            var ac_prog = null;        // 当前进度窗（可能为 null：宿主建不出来时照常跑业务）
            var ac_progIdx = 0;        // 正在处理第几个合成（0 基，按整批的步数算）
            var ac_progTotal = 1;      // 本批一共几步（递归裁剪分两阶段时 = 合成数 × 2）
            // 递归裁剪的「统一扩展 → 统一裁剪」两阶段：进度条按整批步数走，但状态文案里的
            // 「合成 i/N」要按**本阶段**的合成数报，否则会出现「合成 5/8」而整批只有 4 个合成。
            var ac_progPhaseTotal = 0; // 本阶段一共几个合成（0 = 不分阶段）
            var ac_progPhaseIndex = 0; // 本阶段里正在处理第几个（0 基）
            var AC_PROG_SCAN = 0.95;   // 单个合成里「逐帧扫描」占的进度比例（其余留给裁剪与收尾）
            var AC_PROG_REFINE = 0.03; // 精测候选帧阶段占的比例（紧跟在扫描之后）

            // 把「第 ac_progIdx 个合成、合成内进度 f（0..1）」换算成整批进度刷到窗口上
            function ac_progShow(f, statusTxt) {
                if (ac_prog == null) { return; }
                var n = (ac_progTotal > 0) ? ac_progTotal : 1;
                var one = (ac_progIdx >= 0 && ac_progIdx < n) ? ac_progIdx : 0;
                var v = Number(f);
                if (!isFinite(v) || v < 0) { v = 0; }
                if (v > 1) { v = 1; }
                ac_prog.setFraction((one + v) / n, statusTxt);
            }

            function ac_progCompTag() {
                if (ac_progPhaseTotal > 1) {
                    return qcT("（合成 ") + (ac_progPhaseIndex + 1) + "/" + ac_progPhaseTotal + qcT("）");
                }
                if (ac_progTotal <= 1) { return ""; }
                return qcT("（合成 ") + (ac_progIdx + 1) + "/" + ac_progTotal + qcT("）");
            }

            // 单个合成：返回 { changed, line, problem, errs }
            // activeComp：ac_doFullCrop 在建临时合成前抓好的当前合成（同 ac_doCrop）。
            // pre：同 ac_cropOneComp —— 递归裁剪统一扩展那一趟留下的 { w0, h0, expRes, errs }。
            function ac_fullCropOne(comp, opts, activeComp, pre) {
                // problem / fail 的分工同 ac_cropOneComp（只有 fail 才弹窗）
                var out = { changed: false, line: "", problem: false, fail: false, errs: [] };
                var w = 0, h = 0, dur = 0;
                try { w = comp.width; h = comp.height; dur = comp.duration; } catch (e0) {
                    out.line = comp.name + qcT("：读取合成属性失败");
                    out.fail = true;
                    out.problem = true;
                    return out;
                }
                if (!(dur > 0)) {
                    out.line = comp.name + qcT("：合成时长为 0，无可分析内容");
                    out.fail = true;
                    out.problem = true;
                    return out;
                }
                var fr = 0;
                try { fr = comp.frameRate; } catch (eFR) { fr = 0; }
                var fd = (fr > 0) ? (1 / fr) : (1 / 25);

                var w0 = w, h0 = h; // 「扩展」前的原始尺寸（报告与「尺寸是否变化」用）
                var cl = ac_compLayers(comp, activeComp);
                if (cl.layers.length === 0) {
                    out.line = comp.name + qcT("：合成里没有图层");
                    out.fail = true;
                    out.problem = true;
                    return out;
                }

                // 时间范围：内容图层 In/Out 并集（内容不可能出现在所有图层区间之外），夹到 [0, dur]
                var minIn = null, maxOut = null;
                for (var i = 0; i < cl.layers.length; i++) {
                    var inP = null, outP = null;
                    try { inP = cl.layers[i].inPoint; outP = cl.layers[i].outPoint; } catch (e) { continue; }
                    if (inP == null || outP == null) { continue; }
                    if (minIn == null || inP < minIn) { minIn = inP; }
                    if (maxOut == null || outP > maxOut) { maxOut = outP; }
                }
                var t0 = (minIn != null && minIn > 0) ? minIn : 0;
                var t1 = (maxOut != null && maxOut < dur) ? maxOut : dur;
                if (!(t1 > t0)) { t0 = 0; t1 = dur; }
                var tail = fd * 0.5; // duration/outPoint 是排他端点，采在端点上拿到的是空帧
                var nFrames = Math.max(1, Math.round((t1 - tail - t0) / fd) + 1);

                // 当前时间（校验用基准帧）：找不到引用图层时用合成自身时间
                var tNow = 0;
                try { tNow = comp.time; } catch (eTN) { tNow = 0; }
                if (typeof tNow !== "number" || !isFinite(tNow)) { tNow = 0; }

                // ---- 「扩展」预扩画幅----
                // 与「单帧」同一套语义：逐帧分析前先把画幅四周各外扩 N 像素、内容整体平移
                // (+N,+N)，让画幅外 N 像素内的内容进入画幅参与逐帧边界判定。
                // 递归裁剪已经整批统一扩过（pre），这里只把当时的原始尺寸与结果取回来。
                var expRes = null;
                if (pre != null) {
                    w0 = pre.w0;
                    h0 = pre.h0;
                    expRes = (pre.expRes != null) ? pre.expRes : null;
                    if (pre.errs != null) {
                        for (var pre2 = 0; pre2 < pre.errs.length; pre2++) { out.errs.push(pre.errs[pre2]); }
                    }
                } else if (opts.exp > 0) {
                    expRes = ac_expandCanvas(comp, opts.exp, out.errs, tNow, opts.syncNested);
                    // 扩展失败时插件也可能已经动过画幅，一律回读当前尺寸
                    try { w = comp.width; h = comp.height; } catch (eEX) { }
                }

                var union = null, scanned = 0, failedEvals = 0, canceled = false;
                var measureTxt = "";
                var pngFrameWhy = ""; // 部分帧失败时的真实原因（写进报告，避免只报「N 帧求值失败」）
                // ---- 首选一：逐帧像素级 alpha 扫描（只走配套插件 + 粗扫→细化）----
                // 插件后端省掉 PNG 编码/落盘/PowerShell/解码；两条后端都走「粗扫（降采样）→
                // 边界候选帧全分辨率细化」，结果与逐帧全分辨率等价。
                // 「配套插件」「像素级扫描」两个勾选已移除，所以这里不再有开关。
                {
                    var times = [];
                    for (var kk = 0; kk < nFrames; kk++) {
                        var tk = t0 + kk * fd;
                        if (tk > t1 - tail) { tk = t1 - tail; }
                        times.push(tk);
                    }
                    // 进度窗不在这里建、也不在这里关：整批共用一个窗，由 ac_doFullCrop 建 / 关，
                    // 生命周期覆盖「逐帧扫描 → 原生裁剪 → 收尾」（见 ac_prog 那段注释）。
                    // 进第一批前先给一句状态：首批恒为 1 帧，大合成上这一帧就可能渲染很久，
                    // 别让用户对着一条空进度条干等（还以为窗口死了）。
                    ac_progShow(0, qcT("正在启动逐帧测量（共 ") + nFrames + qcT(" 帧）…") + ac_progCompTag());
                    var mp = null;
                    // 每批发出之前问一次「用户是否已请求取消」：按钮点击要等宿主空闲时才分派得进来，
                    // 键盘手势（Ctrl+Shift）则是这里现读键态 —— 两种都在这一问里生效。
                    // 只在块间问是不够的，还要靠 hook 里的判定，以及插件对 cancel.flag 的轮询。
                    var acPoll = function () { return qc_progCancelled(ac_prog); };
                    try {
                        mp = ac_measureUnion(comp, times, opts, cl, out.errs, function (done, total, tv, phase, pds) {
                            var frac = (total > 0) ? (done / total) : 1;
                            if (phase === "refine") {
                                // 精测候选帧：扫描之后那一小段，只走几个百分点，主要靠文案
                                ac_progShow(AC_PROG_SCAN + AC_PROG_REFINE * frac, qcT("精测边界帧 ") + done + "/" + total +
                                    ac_progCompTag());
                                return (qc_progCancelled(ac_prog) !== true);
                            }
                            scanned = done;
                            ac_progShow(AC_PROG_SCAN * frac, qcT("第 ") + done + "/" + total + qcT(" 帧") + ac_progCompTag());
                            return (qc_progCancelled(ac_prog) !== true);
                        }, acPoll);
                    } catch (eMP) { mp = null; }
                    finally {
                        // 关窗不在这里做（窗口要活到原生裁剪与收尾做完，见 ac_prog 那段注释）。
                        // 只让一口气：宿主趁这几十毫秒处理一轮消息，刚刷上去的进度条真正上屏、
                        // 系统也把「无响应」的 ghost 撤掉——再进下一段长命令（原生裁剪）。
                        try { $.sleep(30); } catch (eY2) { }
                    }
                    if (mp != null && mp.ok === true) {
                        if (mp.canceled === true) { canceled = true; }
                        union = mp.union;
                        failedEvals += mp.failed;
                        if (mp.failed > 0 && mp.why !== "") { pngFrameWhy = mp.why; }
                        if (mp.hideFail > 0) { out.errs.push(mp.hideFail + qcT(" 个未选图层无法临时隐藏，其内容仍计入了边界")); }
                        var backendTxt = qcT("像素级 alpha 扫描（配套插件 QuickComp.aex：AEGP 逐帧渲染 → ") +
                            qcT("直接读渲染缓冲 alpha 平面，无 PNG 编码/落盘/PowerShell/解码）");
                        measureTxt = ac_measureDesc(mp, backendTxt);
                        // 实际渲染过的帧数 = 先验帧 + 粗扫（可能提前结束）+ 精测。用它替代进度条计数，
                        // 否则「并集已铺满画幅而提前结束」会被报成整段帧数，看不出扫描其实没跑完。
                        var realN = (mp.probeN || 0) + ((mp.scannedN > 0) ? mp.scannedN : scanned) + (mp.refineN || 0);
                        if (realN > 0) { scanned = realN; }
                        // 近似要让用户看见，而不是只藏在「测量」那一行里
                        if (mp.ds > 1 && mp.exact !== true && mp.candidates > 0) {
                            out.errs.push(qcT("扫描精度 1/") + mp.ds + qcT(" 的边界候选帧有 ") + mp.candidates +
                                qcT(" 个、超过自适应上限，已均匀采样：") + (mp.refineN) + qcT(" 帧全分辨率复测 + 其余帧用低精度框兜底。") +
                                qcT("内容一定不会被裁掉，但画面四周可能比真实内容多留最多 ") + (mp.ds - 1) +
                                qcT(" 像素。要逐像素精确请把「扫描精度」设为「1（全分辨率）」。"));
                        }
                    } else {
                        // 只走插件：没测出来就报失败（测量只读，合成未被改动，可直接重试）。
                        out.line = comp.name + qcT("：测量失败 —— ") +
                            ((mp != null && mp.why !== "") ? mp.why : qcT("配套插件不可用")) +
                            qcT("\n 本版本只使用配套插件 QuickComp.aex 测量内容边界，不再回退 PNG 扫描 / 表达式取样：") +
                            qcT("请确认插件已装好并重启过 AE。合成未被改动，可直接重试。");
                        out.fail = true;
                        out.problem = true;
                        return out;
                    }
                }

                if (canceled) {
                    out.canceled = true;
                    out.changed = (w !== w0 || h !== h0);
                    out.line = comp.name + qcT("：已取消（扫描了 ") + scanned + "/" + nFrames +
                        (out.changed ? qcT(" 帧，已扩展画幅，可撤销）") : qcT(" 帧，合成未做任何改动）"));
                    out.problem = true;
                    return out;
                }
                if (union == null) {
                    out.line = comp.name + qcT("：") + t0.toFixed(3) + "~" + t1.toFixed(3) + qcT(" 秒（逐帧扫描 ") + scanned +
                        qcT(" 帧）没有任何可裁剪的内容") + (failedEvals > 0 ? qcT("（其中 ") + failedEvals + qcT(" 帧求值失败") +
                        (pngFrameWhy !== "" ? qcT("：") + pngFrameWhy : "") + qcT("）") : "");
                    out.fail = true;
                    out.problem = true;
                    return out;
                }

                // 扫描做完：本合成段走到 95%，剩下的百分点留给原生裁剪与收尾 ——
                // 进度条拉满的那一刻正好是裁剪真正做完的时候。
                ac_progShow(AC_PROG_SCAN, qcT("正在按内容边界原生裁剪「") + comp.name + qcT("」…") + ac_progCompTag());

                var pad = opts.pad; // 「扩展」不再是留白的一部分：它是画幅预扩（ac_expandCanvas）
                // 内容已占满整幅且不留白：裁剪的尺寸与位移都是 0，改尺寸与空层平移全是空操作 ——
                // 不碰合成（不留无意义的撤销点）。「锚点居中」是独立选项，照常执行。
                var noCrop = (pad === 0 && ac_boundsIsFull(union, w, h));
                var res = null;
                if (noCrop) {
                    out.changed = (w !== w0 || h !== h0);
                } else {
                    res = ac_cropComp(comp, union.l, union.t, union.r, union.b, pad, out.errs, tNow, opts.syncNested);
                    if (res.aborted === true) {
                        out.line = comp.name + (res.stateChanged === true
                            ? qcT("：裁剪未完成，合成可能已改动\n ")
                            : qcT("：原生裁剪未能完成（合成未被改动）\n ")) +
                            ((out.errs.length > 0) ? out.errs[out.errs.length - 1] : qcT("请用 Ctrl+Z 撤销后重试"));
                        out.fail = true;
                        out.problem = true;
                        return out;
                    }
                    out.changed = (res.w !== w0 || res.h !== h0);
                }

                var nothingMoved = (res != null && res.movedN === 0 && res.badLayers.length > 0);
                // 空操作那条：勾了「扩展」时画幅已经被扩展改过（也是真实改动），所以措辞要分开
                var noCropTxt = comp.name + qcT("：") + w + "×" + h + qcT(" 已被内容铺满") +
                    ((expRes != null) ? qcT("（「扩展」") + opts.exp + qcT(" 像素后）") : "") + qcT("，留白 0 → ") +
                    ((expRes != null) ? qcT("最终裁剪是空操作，这次画幅改动只来自「扩展」")
                                      : qcT("无需裁剪，合成未改动"));
                out.line = noCrop
                    ? noCropTxt
                    : (comp.name + " → " + res.w + "×" + res.h + qcT("（原 ") + w0 + "×" + h0 +
                       qcT("，全时段内容框 ") + Math.round(union.r - union.l + 1) + "×" + Math.round(union.b - union.t + 1) +
                       qcT("，留白 ") + pad + qcT("）"));
                out.line += qcT("\n 逐帧扫描 ") + scanned + qcT(" 帧（") + t0.toFixed(3) + "~" + t1.toFixed(3) + qcT(" 秒）") +
                    (failedEvals > 0 ? qcT("，其中 ") + failedEvals + qcT(" 帧求值失败") + (pngFrameWhy !== "" ? qcT("（") + pngFrameWhy + qcT("）") : "") : "");
                if (measureTxt !== "") { out.line += qcT("\n 测量：") + measureTxt; }
                if (expRes != null) {
                    out.line += qcT("\n 「扩展」") + opts.exp + qcT(" 像素：画幅先扩到 ") + expRes.w + "×" + expRes.h +
                        qcT(" 再逐帧找内容（原本画幅外 ") + opts.exp + qcT(" 像素内的内容已纳入边界）");
                }
                if (res != null) {
                    out.line += "\n " + ac_shiftLine(res);
                    if (res.suspectRefs === true) { out.fail = true; out.problem = true; } // 同 ac_cropOneComp：引用层认错 → 画布不对，必须弹窗
                    if (res.nullUsed !== true) { out.problem = true; }
                    if (res.exprNames != null && res.exprNames.length > 0) {
                        out.line += "\n " + ac_exprLine(res);
                    }
                }
                if (nothingMoved) {
                    out.line += qcT("\n ⚠ 根图层位置全部未按位移生效（见下方错误项）：嵌套引用已保持裁前数值（父合成画面不动），但合成内画面会有位移，请把上面的错误项发回给开发者定位");
                    out.fail = true;
                    out.problem = true;
                }
                if (res != null && res.refs != null && res.refs.total > 0) {
                    if (res.refs.count === res.refs.total) {
                        out.line += qcT("\n 已校正 ") + res.refs.count + qcT(" 个嵌套引用图层：锚点 = 裁前快照 + 内容位移、位置 = 裁前快照") +
                            (res.refs.masks > 0 ? qcT("、遮罩路径 ") + res.refs.masks + qcT(" 条同步平移") : "") +
                            qcT("（回读校验通过），父合成画面不位移");
                    } else {
                        out.line += qcT("\n ⚠ 嵌套引用校正 ") + res.refs.count + "/" + res.refs.total + qcT(" 个通过，未通过的见错误项");
                        out.fail = true;
                        out.problem = true;
                    }
                    if (res.refs.maskFail > 0) {
                        out.line += qcT("\n ⚠ 有 ") + res.refs.maskFail + "/" + res.refs.maskTotal + qcT(" 条遮罩路径未同步平移（见错误项）");
                        out.fail = true;
                        out.problem = true;
                    }
                    if (res.refs.detail !== "") { out.line += "\n " + res.refs.detail; }
                }
                if (res != null && res.lockedN > 0) {
                    out.line += qcT("\n 已临时解锁 ") + res.lockedN + qcT(" 个锁定图层参与平移（裁完保持锁定状态）");
                }
                if (!cl.usedSel) {
                    out.line += qcT("\n 按全部图层计算");
                } else {
                    out.line += qcT("\n 只按所选图层计算（未选图层在分析期间被临时隐藏），超出新画幅的部分会被裁掉（Ctrl+Z 可撤销）");
                }
                if (out.errs.length > 0) {
                    out.line += qcT("\n 有 ") + out.errs.length + qcT(" 项未能处理：") + out.errs.slice(0, 4).join(qcT("；"));
                    out.problem = true;
                }
                if (!noCrop && !out.changed) {
                    out.line += qcT("\n 尺寸未变化：全时段内容框加留白后已与画幅一致");
                    out.problem = true;
                }
                // 偏差线索已由更早、更准的两处覆盖：插件回读每个根图层位置（ac_shiftLine），
                // 以及嵌套引用校正的回读结果（res.refs）。
                // 裁后锚点居中：同「单帧」，画面不动
                var acAncLine2 = ac_afterCropAnchor(comp, opts, tNow, out.errs, activeComp);
                if (acAncLine2 !== "") { out.line += "\n " + acAncLine2; }
                // 这个合成真正做完了：本合成段走到 100%（整批的 100% 由 ac_doFullCrop 在最后一个
                // 合成之后 finish() 拉满并自动关窗）。失败/取消的早退路径到不了这里，也不会显示 100%。
                ac_progShow(1, qcT("「") + comp.name + qcT("」裁剪完成") + ac_progCompTag());
                return out;
            }

            // 全片裁剪的**执行体**：与 ac_cropOnce 同一个形状 —— 取目标 → 逐个逐帧裁 → 汇总文案，
            // 只**返回**结果，不弹窗、不写报告（汇报交给调用方：全片按钮自己报一次，
            // 「创建合成」按住 Alt 时把这份结果并进它那份报告）。
            // 返回 null = 当前没有可裁剪的目标（提示文案由调用方给）。
            function ac_fullCropOnce() {
                var tgt = ac_targetComps();
                if (tgt.items.length === 0) {
                    return null;
                }
                // 设置现在住在「选项」窗口里：先确保它存在再读控件——
                // 用户可能从没打开过「选项」，此时窗口按需重建，控件值由 app.settings 恢复
                ensureOptDlg();
                var opts = ac_readOpts();
                tcd_savePrefs();

                // 与 ac_doCrop 同理：在建任何临时取样合成之前抓一次当前合成
                var activeAtStart = ac_currentComp();

                // 上一轮可能留下的进度窗（脚本被 Esc 中止、或收尾没走到）先关掉：
                // 否则屏幕上会挂着一个「关不掉的进度条」，而它其实已经不属于任何流程了。
                qc_progCloseStale();

                var lines = [], failLines = [], fails = 0, changed = 0, canceled = false;
                app.beginUndoGroup(qcT("裁剪合成：全片"));
                try {
                    // 进度窗覆盖整批：逐帧扫描 → 原生裁剪 → 收尾。到最后一个合成裁完才拉满 100%，
                    // 停留一小会儿让用户看见，然后自动关窗（ProgressDlg.finish）。
                    // 建不起来（宿主 ScriptUI 异常）就照常跑业务，只是没有进度显示。
                    ac_prog = new ProgressDlg().create();
                    ac_progTotal = tgt.items.length;
                    // 上一轮递归裁剪若被中断，可能留下「分阶段」的进度文案状态：这里清掉
                    ac_progPhaseTotal = 0;
                    ac_progPhaseIndex = 0;
                    for (var i = 0; i < tgt.items.length; i++) {
                        ac_progIdx = i;
                        ac_progShow(0, qcT("正在处理「") + tgt.items[i].comp.name + qcT("」…") + ac_progCompTag());
                        var r = null;
                        try { r = ac_fullCropOne(tgt.items[i].comp, opts, activeAtStart); }
                        catch (eOne) { r = { changed: false, line: qcT("处理失败：") + eOne.message, problem: true, fail: true }; }
                        if (r != null && r.line !== "") {
                            lines.push(r.line);
                            // 弹窗只报失败项：哪条合成 + 失败原因（取 ⚠ 那条或首行）
                            if (r.fail === true) { failLines.push(qc_failReason(r.line)); }
                        }
                        if (r != null && r.fail === true) { fails++; }
                        if (r != null && r.changed === true) { changed++; }
                        // 用户取消：整批就此收手（否则下一个合成会接着从头扫，等于取消没生效）
                        if (ac_prog != null && ac_prog.cancel === true) { canceled = true; break; }
                    }
                } finally {
                    var acPg = ac_prog;
                    ac_prog = null;
                    ac_progIdx = 0;
                    ac_progTotal = 1;
                    ac_progPhaseTotal = 0;
                    ac_progPhaseIndex = 0;
                    if (acPg != null) {
                        if (canceled === true) { acPg.abort(qcT("已取消")); }
                        else { acPg.finish((fails > 0) ? (qcT("完成（") + fails + qcT(" 个合成有失败项，详见报告）")) : qcT("全部完成")); }
                    }
                    app.endUndoGroup();
                }
                if (canceled === true) {
                    lines.push(qcT("已取消：剩下的合成未处理（已完成部分的改动可用 Ctrl+Z 撤销）"));
                }

                var msg = qcT("全片（v") + tcd_version + qcT("）：处理 ") + tgt.items.length + qcT(" 个合成，其中 ") + changed + qcT(" 个尺寸有变化");
                if (tgt.how === "active") {
                    msg += qcT("\n（未选中合成，按当前打开的合成处理；在项目面板里选中合成可批量处理）");
                }
                if (lines.length > 0) { msg += "\n" + lines.join("\n"); }
                return { msg: msg, fails: fails, failLines: failLines };
            }

            // 「全片」按钮：没有目标就提示怎么选，有目标就按「失败才弹窗」的老规矩汇报
            function ac_doFullCrop() {
                var r = ac_fullCropOnce();
                if (r == null) {
                    qc_alert(qcT("请先选中要全片裁切的合成：\n\n· 在时间轴里选中合成图层 → 裁它引用的嵌套合成\n· 或在项目面板里选中合成"));
                    return;
                }
                qc_report(r.msg, r.fails > 0, qc_failAlert(qcT("全片"), r.fails, r.failLines));
            }

            // 每次只处理一个合成，结束撤销组后把执行权交回 AE。
            function ac_scheduleRecursiveCrop() {
                app.scheduleTask("if (typeof __qcRecursiveCropStep === 'function') { __qcRecursiveCropStep(); }", 25, false);
            }

            // 递归裁剪的第一阶段（「统一扩展」）：只把画幅四周外扩 N 像素、内容整体平移，
            // 不测量、不收紧。原始尺寸与扩展结果都记在 batch 上，第二阶段的 ac_crop*One
            // 通过 ac_preOf() 取用 —— 整批先在同一个口径下把画幅扩好，再逐个收紧到内容框，
            // 而不是「扩展一个、裁剪一个」。
            function ac_expandStepRecursive(batch, item) {
                var out = { changed: false, line: "", fail: false, errs: [] };
                var comp = item.comp, id = 0;
                // 合成已移除 / 尺寸读不出来：这里不报，交给第二阶段照常报一遍
                //（否则同一个合成会在报告里失败两次）
                try { id = comp.id; } catch (eId) { return out; }
                var w = 0, h = 0;
                try { w = comp.width; h = comp.height; } catch (eSize) { return out; }
                batch.orig[id] = { w: w, h: h };
                var tS = 0;
                try { tS = batch.fullRange ? comp.time : item.time; } catch (eT) { tS = 0; }
                if (typeof tS !== "number" || !isFinite(tS)) { tS = 0; }

                ac_progShow(0.05, qcT("统一扩展「") + item.name + qcT("」") + " " + batch.opts.exp +
                    qcT(" 像素…") + ac_progCompTag());
                app.beginUndoGroup(batch.title);
                var res = null;
                try {
                    res = ac_expandCanvas(comp, batch.opts.exp, out.errs, tS, batch.opts.syncNested);
                } catch (eExp) {
                    out.errs.push(qcT("扩展抛异常：") + eExp.message);
                } finally {
                    app.endUndoGroup();
                }
                batch.expRes[id] = res;
                if (out.errs.length > 0) { batch.expErrs[id] = out.errs; }
                if (res != null) {
                    ac_progShow(1, qcT("已扩展「") + item.name + qcT("」") + ac_progCompTag());
                }
                return out;
            }

            // 第二阶段用：取第一阶段留下的「扩展前尺寸 + 扩展结果 + 扩展报错」。
            // 返回 null 表示这一批没走统一扩展，此时 ac_crop*One 会照旧在裁剪前现场扩展一次。
            function ac_preOf(batch, item) {
                if (!batch.expand) { return null; }
                var id = 0;
                try { id = item.comp.id; } catch (eId) { return null; }
                var o = batch.orig[id];
                if (o == null) {
                    // 第一阶段没轮到它（尺寸读不出来等）。按「没扩过」处理 ——
                    // 绝不能在第二阶段再补一次扩展，否则又成了「扩展一个、裁剪一个」。
                    var w = 0, h = 0;
                    try { w = item.comp.width; h = item.comp.height; } catch (eSz) { return null; }
                    if (!(w > 0 && h > 0)) { return null; }
                    o = { w: w, h: h };
                }
                return {
                    w0: o.w, h0: o.h,
                    expRes: (batch.expRes[id] != null) ? batch.expRes[id] : null,
                    errs: (batch.expErrs[id] != null) ? batch.expErrs[id] : null
                };
            }

            function ac_finishRecursiveCrop(batch, canceled, errorText) {
                delete $.global.__qcRecursiveCropStep;
                var progress = ac_prog;
                ac_prog = null;
                ac_progIdx = 0;
                ac_progTotal = 1;
                ac_progPhaseTotal = 0;
                ac_progPhaseIndex = 0;
                try { myPal.grp.enabled = batch.panelEnabled; } catch (ePanel) { }

                if (canceled) { batch.lines.push(qcT("已取消：剩下的合成未处理（已完成部分的改动可用 Ctrl+Z 撤销）")); }
                if (errorText !== "") { batch.lines.push(errorText); }
                var fails = batch.failLines.length;
                if (progress != null) {
                    if (canceled || errorText !== "") { progress.abort(canceled ? qcT("已取消") : qcT("已中断")); }
                    else { progress.finish(fails > 0 ? qcT("完成") : qcT("全部完成")); }
                }
                var message = batch.title + "\n" +
                    qcTf("已处理 {0}/{1} 个合成，{2} 个尺寸有变化", [batch.done, batch.targets.length, batch.changed]);
                // 报告里明说这一批是「先统一扩展、再逐个裁剪」的，免得对比单帧/全片时看不懂尺寸来源
                if (batch.expand) {
                    message += "\n" + qcTf("「扩展」{0} 像素：整批 {1} 个合成先统一外扩画幅，再逐个裁剪", [batch.opts.exp, batch.targets.length]);
                }
                if (batch.lines.length > 0) { message += "\n" + batch.lines.join("\n"); }
                var alertText = fails > 0 ? qc_failAlert(batch.title, fails, batch.failLines) : "";
                if (errorText !== "") { alertText = (alertText !== "" ? alertText + "\n" : "") + errorText; }
                qc_report(message, alertText !== "", alertText);
            }

            function ac_stepRecursiveCrop(batch) {
                var canceled = false, errorText = "";
                try {
                    canceled = ac_prog != null ? qc_progCancelled(ac_prog) : qc_chordHeld();
                    var total = batch.targets.length;
                    // 第一阶段（统一扩展）走完：整批一起转入第二阶段（逐个裁剪）
                    if (!canceled && batch.phase === "expand" && batch.next >= total) {
                        batch.phase = "crop";
                        batch.next = 0;
                    }
                    if (!canceled && batch.next < total) {
                        if (!isValid(batch.projectRoot)) { throw new Error(qcT("工程已切换，裁剪已停止")); }
                        var plugin = ac_pluginDetect();
                        if (plugin.ok !== true) { throw new Error(plugin.why); }

                        var item = batch.targets[batch.next];
                        // 两阶段时进度条按「整批 2N 步」走；文案里的「合成 i/N」仍按本阶段计
                        ac_progIdx = ((batch.phase === "expand") ? 0 : (batch.expand ? total : 0)) + batch.next;
                        ac_progPhaseTotal = batch.expand ? total : 0;
                        ac_progPhaseIndex = batch.next;
                        batch.next++;

                        var result;
                        if (batch.phase === "expand") {
                            result = ac_expandStepRecursive(batch, item);
                        } else {
                            if (!isValid(item.comp)) {
                                result = { fail: true, line: item.name + " · " + qcT("合成已移除") };
                            } else {
                                ac_progShow(0, qcT("正在处理「") + item.name + qcT("」…") + ac_progCompTag());
                                app.beginUndoGroup(batch.title);
                                try {
                                    result = batch.fullRange
                                        ? ac_fullCropOne(item.comp, batch.opts, false, ac_preOf(batch, item))
                                        : ac_cropOneComp(item.comp, batch.opts, item.time, false, ac_preOf(batch, item));
                                } catch (eCrop) {
                                    result = { fail: true, line: item.name + " · " + qcT("处理失败：") + eCrop.message };
                                } finally {
                                    app.endUndoGroup();
                                }
                            }
                            batch.done++;
                        }
                        if (result.line !== "") { batch.lines.push(result.line); }
                        if (result.fail === true) { batch.failLines.push(qc_failReason(result.line)); }
                        if (result.changed === true) { batch.changed++; }
                        canceled = result.canceled === true;
                        // 还有下一个；或者「统一扩展」这一趟刚走完，要再进来一次才翻阶段
                        if (!canceled && (batch.next < total || batch.phase === "expand")) {
                            ac_scheduleRecursiveCrop();
                            return;
                        }
                    }
                } catch (eStep) {
                    errorText = eStep.message || eStep.toString();
                }
                ac_finishRecursiveCrop(batch, canceled, errorText);
            }

            function ac_startRecursiveCrop(fullRange) {
                if (typeof $.global.__qcRecursiveCropStep === "function") { return; }
                var roots = ac_targetComps().items;
                if (roots.length === 0) { qc_alert(qcT("请选择要裁剪的合成")); return; }
                var targets = ac_recursiveTargets(roots, fullRange);
                ensureOptDlg();
                var opts = ac_readOpts();
                // 勾了「扩展」就分两趟：先把这一批合成统一外扩 N 像素（内容整体平移），
                // 再逐个测量、收紧到内容框 —— 而不是「扩展一个、裁剪一个」。
                // 这样整批的画幅一起变大之后才开始收窄，扩展期的引用层重投影不会夹在
                // 各个合成的裁剪中间；报告里也分得清尺寸是哪一步来的。
                var expand = (opts.exp > 0);
                var batch = {
                    fullRange: fullRange, opts: opts, targets: targets,
                    projectRoot: app.project.rootFolder, panelEnabled: myPal.grp.enabled,
                    title: qcTf("递归裁剪 · {0}", [fullRange ? qcT("全片") : qcT("单帧")]),
                    expand: expand, phase: expand ? "expand" : "crop", next: 0, done: 0,
                    orig: {}, expRes: {}, expErrs: {},
                    changed: 0, lines: [], failLines: []
                };
                tcd_savePrefs();
                try {
                    $.global.__qcRecursiveCropStep = function () { ac_stepRecursiveCrop(batch); };
                    myPal.grp.enabled = false;
                    ac_prog = new ProgressDlg().create();
                    ac_progTotal = targets.length * (expand ? 2 : 1);
                    ac_scheduleRecursiveCrop();
                } catch (eStart) {
                    ac_finishRecursiveCrop(batch, false, eStart.message || eStart.toString());
                }
            }

            // ---------- 遮罩选择小窗（>1 个遮罩时才弹） ----------
            function ac_chooseMask(layer) {
                var names = [];
                try {
                    for (var i = 1; i <= layer.mask.numProperties; i++) { names.push(layer.mask(i).name); }
                } catch (e) { }
                if (names.length === 0) { return null; }
                if (names.length === 1) { return names[0]; }

                var dlg = new Window("dialog", tcd_scriptName + " · " + qcT("选择遮罩"));
                dlg.grp = dlg.add("group { orientation:'column', alignment:['fill','fill'], alignChildren:['fill','top'], spacing:8, margins:12 }");
                dlg.grp.lst = dlg.grp.add("listbox", undefined, names);
                dlg.grp.lst.preferredSize = [260, 140];
                dlg.grp.lst.selection = 0;
                dlg.grp.btnRow = dlg.grp.add("group { orientation:'row', alignment:['fill','top'] }");
                dlg.grp.btnRow.okBtn = dlg.grp.btnRow.add("button", undefined, qcT("确定"));
                dlg.grp.btnRow.cancelBtn = dlg.grp.btnRow.add("button", undefined, qcT("取消"));
                var picked = null;
                dlg.grp.btnRow.okBtn.onClick = function () {
                    try { picked = dlg.grp.lst.selection ? dlg.grp.lst.selection.text : null; } catch (e) { picked = null; }
                    try { dlg.close(); } catch (e2) { }
                };
                dlg.grp.btnRow.cancelBtn.onClick = function () { try { dlg.close(); } catch (e) { } };
                dlg.layout.layout(true);
                dlg.center();
                dlg.show();
                return picked;
            }

            // ---------- 动作三：蒙版（遮罩裁剪，Mask Crop） ----------
            // 遮罩是图层属性，所以这一项以「当前打开合成里选中的那 1 个图层」为准取遮罩。
            // **裁哪个合成看选中图层**：
            // · 预合成引用图层 → 裁它引用的那个嵌套合成（框用图层空间＝源合成像素空间）；
            // · 其它图层（纯色/素材/文字/形状）→ 裁它所在的合成（框过图层→合成矩阵）。
            function ac_doMaskCrop() {
                var comp = ac_currentComp();
                if (comp == null) { qc_alert(qcT("蒙版裁剪需要选中图层：请先在时间轴里打开该图层所在的合成")); return; }
                var sel = [];
                try {
                    for (var i = 0; i < comp.selectedLayers.length; i++) { sel.push(comp.selectedLayers[i]); }
                } catch (e) { }
                if (sel.length === 0) { qc_alert(qcT("请先在时间轴里选中 1 个带遮罩的图层\n\n（蒙版裁剪按图层上的遮罩取边界，一次只能一个图层）")); return; }
                if (sel.length > 1) { qc_alert(qcT("蒙版裁剪一次只能处理 1 个图层，当前选中了 ") + sel.length + qcT(" 个，请只选一个")); return; }

                var layer = sel[0];
                var maskCount = 0;
                try { maskCount = layer.mask.numProperties; } catch (e2) { maskCount = 0; }
                if (maskCount === 0) { qc_alert(qcT("图层「") + layer.name + qcT("」没有遮罩")); return; }

                var maskName = ac_chooseMask(layer);
                if (maskName == null) { return; }

                // 设置现在住在「选项」窗口里：先确保它存在再读控件——
                // 用户可能从没打开过「选项」，此时窗口按需重建，控件值由 app.settings 恢复
                ensureOptDlg();
                var opts = ac_readOpts();
                tcd_savePrefs();
                var t = comp.time;
                var b = null, errs = [], notes = [], method = "";

                // ---- 裁剪目标------------------------------------------------
                // 选中的是「预合成引用图层」→ 裁**它引用的那个嵌套合成**：遮罩在图层空间里，
                // 而预合成图层的图层空间就是该嵌套合成的像素空间，框直接用；与本脚本
                // 「单帧 / 全片」的取样口径也一致。
                // 其它图层（纯色 / 素材 / 文字 / 形状）没有「源合成」→ 裁它所在的合成，
                // 此时遮罩顶点要过图层→合成矩阵换算。
                // 以前一律按「图层所在的合成」裁，
                // 于是「在父合成里选中一个带蒙版的预合成图层」会把**父合成**裁掉，
                // 而用户要裁的是那个带蒙版的嵌套合成。
                var srcComp = null;
                try {
                    var srcIt = layer.source;
                    if (srcIt != null && (srcIt instanceof CompItem)) { srcComp = srcIt; }
                } catch (eSrc) { srcComp = null; }
                var target = (srcComp != null) ? srcComp : comp;
                var layerSpace = (srcComp != null);
                if (target === comp) {
                    notes.push(qcT("目标合成：图层所在的合成「") + comp.name + qcT("」（选中的不是预合成引用图层，没有源合成可裁）"));
                } else {
                    notes.push(qcT("目标合成：选中图层引用的嵌套合成「") + target.name +
                        qcT("」（不是它所在的父合成「") + comp.name + qcT("」）"));
                }

                // ---- 取遮罩外接框----
                // 裁源合成时直接取图层空间。裁当前合成时使用合成空间，3D 蒙版需要相机投影。
                var mIdx = ac_maskIndexOf(layer, maskName);
                if (mIdx < 0) {
                    qc_alert(qcT("图层「") + layer.name + qcT("」上找不到遮罩「") + maskName + qcT("」（已改名或删除？）"));
                    return;
                }
                var layerIndex = layer.index;
                var layerName = layer.name;
                // 原生蒙版矩阵给的是世界坐标。3D 蒙版在当前合成里裁，须取相机投影后的坐标。
                var projectMask = !layerSpace && ac_layerIs3D(layer);
                var pb = projectMask ? null : ac_pluginMaskBounds(comp, layerIndex, mIdx, errs, layerSpace);
                var domWhy = "";
                if (pb != null && pb.ok === true) {
                    b = pb.box;
                    method = qcT("插件原生（图层 index ") + layer.index + qcT("、遮罩 #") + mIdx + qcT("、") +
                        (layerSpace ? qcT("图层空间＝源合成像素空间") : qcT("合成空间")) + qcT("）");
                    // 独立核对：插件算错时不该静默——
                    // 这正是「画布已经不对」的那一类，写进报告而不是弹窗。
                    var chk = ac_maskBoundsDom(layer, maskName, t, layerSpace);
                    if (chk.box != null) {
                        var dv = Math.max(Math.abs(chk.box.l - b.l), Math.abs(chk.box.t - b.t),
                            Math.abs(chk.box.r - b.r), Math.abs(chk.box.b - b.b));
                        if (dv > 2) {
                            notes.push(qcT("⚠ 插件与脚本算出的遮罩框相差 ") + dv + qcT(" 像素（插件 ") +
                                Math.round(b.l) + "," + Math.round(b.t) + ".." + Math.round(b.r) + "," + Math.round(b.b) +
                                qcT("，脚本 ") + chk.box.l + "," + chk.box.t + ".." + chk.box.r + "," + chk.box.b +
                                qcT("）：已按插件结果裁剪，若画面不对请把此行发回"));
                        }
                    }
                } else {
                    if (pb != null && pb.why !== "") {
                        notes.push(qcT("插件没给遮罩框（") + pb.why + qcT("）：改用脚本 DOM 换算") +
                            qcT("（注意：裁剪本身仍要插件，插件不可用时裁剪会失败）"));
                    }
                    var db = ac_maskBoundsDom(layer, maskName, t, layerSpace);
                    if (db.box != null) {
                        b = db.box;
                        method = qcT("脚本 DOM 换算（") + db.n + qcT(" 顶点，") + layer.index + qcT(" 号图层、") +
                            (layerSpace ? qcT("图层空间＝源合成像素空间") : qcT("合成空间")) + qcT("）");
                    } else {
                        domWhy = db.why;
                    }
                }
                if (b == null) {
                    var whyAll = (domWhy !== "") ? domWhy : qcT("遮罩框无法计算");
                    qc_alert(qcT("遮罩「") + maskName + qcT("」取不到外接框：") + whyAll +
                        (errs.length > 0 ? qcT("\n\n诊断：\n· ") + errs.join("\n· ") : "") +
                        (notes.length > 0 ? "\n· " + notes.join("\n· ") : ""));
                    return;
                }

                // 上一轮可能留下的进度窗（脚本被 Esc 中止 / 收尾没走到）先关掉
                qc_progCloseStale();
                app.beginUndoGroup(qcT("裁剪合成：蒙版"));
                // 蒙版裁剪按遮罩路径顶点定界，与「画幅外内容」无关，故不使用「扩展」
                // （Expand 只被「单帧 / 全片」读取，蒙版不用它）
                var pad = opts.pad;
                var res = ac_cropComp(target, b.l, b.t, b.r, b.b, pad, errs, t, opts.syncNested);
                if (res.aborted === true) {
                    app.endUndoGroup();
                    qc_report(qcT("蒙版（v") + tcd_version + qcT("）：原生裁剪未能完成") +
                        (res.stateChanged === true ? qcT("，合成「") + target.name + qcT("」可能已改动")
                            : qcT("（合成「") + target.name + qcT("」未被改动）")) + "\n" +
                        ((errs.length > 0) ? errs[errs.length - 1] : qcT("请用 Ctrl+Z 撤销后重试")), true);
                    return;
                }
                // 嵌套引用校正（同推导 ②）已在 ac_cropComp 内部完成（快照→改尺寸→绝对写入）
                var nothingMoved = (res.movedN === 0 && res.badLayers.length > 0);
                var maskDeleted = false;
                if (opts.delMask) {
                    try {
                        var maskOwner = (res.scene != null && !layerSpace) ? res.scene.layer(layerIndex) : layer;
                        maskOwner.mask(maskName).remove();
                        maskDeleted = true;
                    } catch (eDel) { errs.push(qcT("遮罩「") + maskName + qcT("」未能删除")); }
                }
                // 裁后锚点居中：与另外两个动作同一套；仍在撤销组内
                // （蒙版这条的目标合成取自己所在的合成，选中的合成图层就是 comp 里那一层）
                var acAncLine3 = ac_afterCropAnchor(target, opts, t, errs, comp);
                app.endUndoGroup();

                var changed = (res.w !== res.oldW || res.h !== res.oldH);
                var msg = qcT("蒙版（v") + tcd_version + qcT("）：按遮罩「") + maskName + qcT("」（在图层「") + layerName + qcT("」上）裁剪 ") +
                    target.name + " → " + res.w + "×" + res.h +
                    qcT("（原 ") + res.oldW + "×" + res.oldH + qcT("，遮罩框 ") +
                    Math.round(b.r - b.l + 1) + "×" + Math.round(b.b - b.t + 1) + " @" +
                    Math.round(b.l) + "," + Math.round(b.t) + qcT("，留白 ") + pad +
                    qcT("，采样时间 ") + t.toFixed(3) + qcT(" 秒，边界取自") + method + qcT("）");
                if (res.refs != null && res.refs.total > 0) {
                    if (res.refs.count === res.refs.total) {
                        msg += qcT("\n已校正 ") + res.refs.count + qcT(" 个嵌套引用图层：锚点 = 裁前快照 + 内容位移、位置 = 裁前快照") +
                            (res.refs.masks > 0 ? qcT("、遮罩路径 ") + res.refs.masks + qcT(" 条同步平移") : "") +
                            qcT("（回读校验通过），父合成画面不位移");
                    } else {
                        msg += qcT("\n⚠ 嵌套引用校正 ") + res.refs.count + "/" + res.refs.total + qcT(" 个通过，未通过的见错误项");
                    }
                    if (res.refs.maskFail > 0) {
                        msg += qcT("\n⚠ 有 ") + res.refs.maskFail + "/" + res.refs.maskTotal + qcT(" 条遮罩路径未同步平移（见错误项）");
                    }
                    if (res.refs.detail !== "") { msg += "\n " + res.refs.detail; }
                }
                msg += "\n" + ac_shiftLine(res);
                if (res.nullUsed !== true) { errs.push(qcT("空层法不可用（") + res.nullWhy + qcT("）：已回退逐层写位置")); }
                if (res.exprNames != null && res.exprNames.length > 0) { msg += "\n" + ac_exprLine(res); }
                if (nothingMoved) {
                    msg += qcT("\n⚠ 根图层位置全部未按位移生效（见下方错误项）：嵌套引用已保持裁前数值（父合成画面不动）；请把错误项发回给开发者定位");
                }
                if (res.lockedN > 0) { msg += qcT("\n已临时解锁 ") + res.lockedN + qcT(" 个锁定图层参与平移（裁完保持锁定状态）"); }
                if (maskDeleted) { msg += qcT("\n已删除遮罩「") + maskName + qcT("」"); }
                if (!changed) {
                    if (res.dx !== 0 || res.dy !== 0) {
                        msg += qcT("\n尺寸未变化：遮罩框宽高已与画幅一致，仅内容位置平移到了留白处");
                    } else {
                        msg += qcT("\n尺寸未变化：遮罩框已经与当前画幅一致");
                    }
                }
                if (errs.length > 0) { msg += qcT("\n有 ") + errs.length + qcT(" 项未能处理：") + errs.slice(0, 4).join(qcT("；")); }
                if (acAncLine3 !== "") { msg += "\n" + acAncLine3; }
                if (notes.length > 0) { msg += "\n" + notes.join("\n"); }
                // 成功不弹窗——「尺寸未变化」「有 N 项未能处理」这类都只写进报告；
                // 只有画面/父合成真的没到位（根图层位移没生效、嵌套引用校正没通过）才提示。
                var acRefsBad = (res.refs != null && res.refs.total > 0 &&
                    (res.refs.count !== res.refs.total || res.refs.maskFail > 0));
                qc_report(msg, nothingMoved === true || acRefsBad === true || res.suspectRefs === true);
            }

            // ---------- 主面板按钮的辅助键 ----------
            // 「创建合成」按住辅助键时走另一条路：
            //   Ctrl（macOS 的 Cmd）＝ 走 AE **官方的预合成**：选中的所有图层打成一个预合成；
            //   Shift               ＝ 建完按**单帧**裁一次（贴当前时间的内容边界）；
            //   Alt                 ＝ 建完按**全片**裁一次（整个时段的内容都不被截断）。
            // 键态用 ScriptUI.environment.keyboardState **主动读**：它与事件对象无关，
            // onClick 里读到的就是点下去那一刻的真实按键（与进度窗的取消手势同一套读法）。
            // 读不到（宿主没实现键盘状态、控件已失效、抛出异常）时一律当作没按辅助键 ——
            // 宁可走默认那条路，也不要因为读键失败把默认行为改掉。
            function qc_modKeys() {
                var r = { ctrl: false, alt: false, shift: false };
                try {
                    var ks = ScriptUI.environment.keyboardState;
                    if (ks != null) {
                        r.ctrl = (ks.ctrlKey === true || ks.metaKey === true);
                        r.alt = (ks.altKey === true);
                        r.shift = (ks.shiftKey === true);
                    }
                } catch (eKS) { }
                return r;
            }

            // 「创建合成」按钮的提示语随「选项」里的方式变：Ctrl 的含义是**取反**，
            // 逐个时它写「按住Ctrl合并创建合成」、合并时写「按住Ctrl逐个创建合成」——
            // 提示语必须说清这一次会得到哪一种，否则用户以为 Ctrl 只有一个固定含义。
            // 文案同时写进 __qcZhTip：qc_langize 之后按它刷新，切换语言也换得对。
            function pre_tipUpdate(merge) {
                try {
                    var zh = (merge === true)
                        ? "为选中图层创建预合成，按住Ctrl逐个创建合成、按住Shift创建后单帧裁剪、按住Alt创建后全片裁剪"
                        : "为选中图层创建预合成，按住Ctrl合并创建合成、按住Shift创建后单帧裁剪、按住Alt创建后全片裁剪";
                    var b = myPal.grp.mainRow1.preBtn;
                    b.__qcZhTip = zh;
                    b.helpTip = qcT(zh);
                } catch (eTip) { }
            }

            // 面板起来时「选项」窗口还没建（它是按需重建的），所以提示语要读**存着**的偏好：
            // 与 tcd_loadAndRegPref 同一套编码（escape 过的字符串，true/false 不区分大小写）。
            function pre_savedMerge() {
                var v = false;
                try {
                    if (app.settings.haveSetting(tcd_scriptName, "rbMerge")) {
                        v = (/^true$/i).test(unescape(app.settings.getSetting(tcd_scriptName, "rbMerge")));
                    }
                } catch (ePref) { v = false; }
                return v;
            }

            // ---------- 主面板按钮 ----------
            myPal.grp.mainRow1.preBtn.onClick = function () { bpc_doPreComp(qc_modKeys()); }
            myPal.grp.mainRow1.unBtn.onClick = function () { bpc_doUnPreComp(); }
            // 「复制合成」：普通点击＝直接复制；按住 Ctrl（macOS 的 Cmd）＝打开只含「复制合成」选项的
            // 二级窗口（窗内「复制」按钮按当前设置执行，等同这里那一下），先把选项调好再复制。
            // 键态读法与其它辅助键同一套（qc_modKeys 主动读 keyboardState，读不到就当没按）。
            myPal.grp.mainRow1.dupBtn.onClick = function () {
                if (qc_modKeys().ctrl === true) { qc_showOptDlg("dup"); return; }
                bpc_doDuplicate();
            }
            myPal.grp.mainRow2.matchBtn.onClick = function () { mc_doMatch(qc_modKeys()); }
            // 逐帧烘焙：以时间轴里选中关键帧的首尾为范围，把有选中关键帧的属性逐帧写成关键帧。
            myPal.grp.mainRow2.bakeBtn.onClick = function () { bk_doBake(); }
            // 快速放大：把当前打开合成（没有则项目面板选中的合成）的画幅四周各外扩设定的像素数
            myPal.grp.mainRow2.acQuickBtn.onClick = function () { ac_doQuickEnlarge(); }
            myPal.grp.mainRow2.csBtn.onClick = function () {
                var d = ensureCsDlg();
                try { d.layout.layout(true); d.layout.resize(); } catch (e) { }
                d.center();
                qc_guardDialogSize(d); // 打开后按实际内容再校对一次最小尺寸
                d.show();
            }
            myPal.grp.mainRow4.optBtn.onClick = function () {
                qc_showOptDlg("all");
            }
            // 自动裁剪由主面板三个按钮直接触发（原「自动裁剪」二级窗口已取消，
            // 三个动作不再需要一个常驻窗口；设置全部在「选项 · 裁剪合成」里，动作内部按需取）
            myPal.grp.mainRow3.acOneBtn.onClick = function () {
                if (qc_modKeys().ctrl) { ac_startRecursiveCrop(false); }
                else { ac_doCrop(); }
            }
            myPal.grp.mainRow3.acFullBtn.onClick = function () {
                if (qc_modKeys().ctrl) { ac_startRecursiveCrop(true); }
                else { ac_doFullCrop(); }
            }
            myPal.grp.mainRow3.acMaskBtn.onClick = function () { ac_doMaskCrop(); }

            // -------------------- 匹配时长 --------------------
            // 把「目标时长」向下贯穿到当前合成的图层与嵌套预合成：
            // · 图层：outPoint = inPoint + 目标时长（保持入点，图层铺满目标时长）
            // · 嵌套预合成图层：先把源合成时长拉够（否则图层 outPoint 会被源长度截断），
            // 若勾选「包含嵌套图层」再递归处理源合成内部的图层，一直做到最深层
            // · 「嵌套缩放」可把嵌套预合成图层缩放成适合当前合成
            // 目标时长来源：当前合成时长 / 当前时间指示器位置（+1 帧）/ 自定义时:分:秒:帧
            function mc_drpText(drp) {
                return qc_drpKey(drp);   // 规范值（中文）：与语言无关，逻辑照旧
            }

            // 「自定义」输入框只在来源选「自定义」时可用
            function mc_applyEnable(g) {
                try {
                    g.mcGrp.mcSrcGrp.mcCusTxt.enabled = (mc_drpText(g.mcGrp.mcSrcGrp.mcSrcDrp) === "自定义");
                } catch (e) { }
            }

            // 读选项里的勾选值。控件读不到时退回**默认值**：
            // 「包含嵌套图层」默认是开的，读不到就当成关会静默少做一层递归，
            // 用户看到的只是「子合成没变」——正是这类问题最难排查的地方。
            function mc_optBool(ctrl, def) {
                var v = null;
                try { v = ctrl.value; } catch (e) { v = null; }
                if (v === true || v === false) { return v; }
                if (v == null) { return def; }
                if (typeof v === "string") { return (/^true$/i).test(v); }
                return (v === true);
            }

            // 秒 → 时:分:秒:帧
            function mc_timecode(sec, fps) {
                function pad2(n) { return (n < 10 ? "0" : "") + n; }
                var f = Math.round((sec - Math.floor(sec)) * fps);
                var total = Math.floor(sec) + Math.floor(f / fps);
                f = f % fps;
                var h = Math.floor(total / 3600);
                var m = Math.floor((total % 3600) / 60);
                var s = total % 60;
                return h + ":" + pad2(m) + ":" + pad2(s) + ":" + pad2(f);
            }

            // 要处理的图层。
            // useSel：**当前合成**按时间轴里的选中图层过滤（原版口径：有选中就只处理选中的，
            // 一个都没选才处理全部）。子合成一律传 false —— 那里面是用户的旧选中状态，
            // 拿它过滤会把子合成里其余图层静默漏掉（就是「子合成里的图层一个都没变」那次反馈）。
            function mc_targetLayers(comp, useSel) {
                var out = [];
                if (useSel === true) {
                    try {
                        var sel = comp.selectedLayers;
                        if (sel != null && sel.length > 0) {
                            for (var s = 0; s < sel.length; s++) { out.push(sel[s]); }
                            return out;
                        }
                    } catch (e) { }
                }
                for (var i = 1; i <= comp.numLayers; i++) {
                    try { out.push(comp.layer(i)); } catch (e2) { }
                }
                return out;
            }

            // 一个合成里最晚的入点。出点（outPoint）是**裁切属性**：写进去的值会被合成/源的
            // 长度截断（见开发规范「AE ExtendScript 时间属性陷阱」），所以「入点 + 目标时长」
            // 超过源合成长度时，源合成必须先加长 —— 否则入点靠后的图层回读到的还是被截断的值，
            // 看起来就是「明明匹配了却没变」。
            function mc_maxIn(comp) {
                var maxIn = 0;
                for (var i = 1; i <= comp.numLayers; i++) {
                    var ip = 0;
                    try { ip = Number(comp.layer(i).inPoint); } catch (e) { ip = 0; }
                    if (isFinite(ip) && ip > maxIn) { maxIn = ip; }
                }
                return maxIn;
            }

            // 锁定图层要先**临时解锁**才能写属性：直接往锁定图层写，AE 不报错、值也不变，
            // 表现就是「勾了包含锁定图层也没用」。与裁剪合成 / 锚点居中 / 改尺寸平移同一套做法。
            // 返回 { wasLocked, failed }：wasLocked = 调用方写完要负责锁回；
            // failed = 解不开（这次写入别做了，免得报「成功」却什么都没变）。
            function mc_unlockForWrite(lyr, st) {
                var res = { wasLocked: false, failed: false };
                try { res.wasLocked = (lyr.locked === true); } catch (eLk) { res.wasLocked = false; }
                if (!res.wasLocked) { return res; }
                try { lyr.locked = false; } catch (eUl) { res.failed = true; }
                var stillLocked = false;
                try { stillLocked = (lyr.locked === true); } catch (eLk0) { stillLocked = false; }
                if (stillLocked) { res.failed = true; return res; }
                if (!res.failed) { st.unlocked++; }
                return res;
            }

            // 写一个图层的出点（＝让它的时长等于目标时长）。
            // unlock：勾了「包含锁定图层」时为 true。
            function mc_setLayerOut(lyr, target, st, unlock) {
                var name = "?";
                try { name = lyr.name; } catch (eN) { }
                var inp = 0;
                try { inp = Number(lyr.inPoint); } catch (eI) { inp = 0; }
                if (!isFinite(inp)) { inp = 0; }
                var lock = { wasLocked: false, failed: false };
                if (unlock === true) {
                    lock = mc_unlockForWrite(lyr, st);
                    if (lock.failed) {
                        st.failed++;
                        if (st.errors.length < 8) { st.errors.push(name + qcT("：图层锁定且无法解锁，未匹配")); }
                        return;
                    }
                }
                try {
                    lyr.outPoint = inp + target;
                    st.layers++;
                } catch (e) {
                    st.failed++;
                    if (st.errors.length < 8) { st.errors.push(name + qcT("：") + e.toString()); }
                } finally {
                    // 无论写成功还是抛异常，锁定状态都还原
                    if (lock.wasLocked) { try { lyr.locked = true; } catch (eRl) { } }
                }
            }

            // 嵌套预合成：源合成时长不足时必须先拉够
            function mc_setCompDuration(comp, target, st) {
                try {
                    if (Math.abs(comp.duration - target) > 1e-6) { comp.duration = target; }
                } catch (e) {
                    st.failed++;
                    if (st.errors.length < 8) {
                        var nm = "";
                        try { nm = comp.name; } catch (e2) { }
                        st.errors.push(nm + qcT("：时长无法修改 ") + e.toString());
                    }
                }
            }

            // 缩放属性（Transform > Scale）
            function mc_scaleProp(lyr) {
                var grp = cs_findProp(lyr, ["ADBE Transform Group", "Transform", qcT("变换")]);
                if (grp == null) { return null; }
                return cs_findProp(grp, ["ADBE Scale", "Scale", qcT("缩放")]);
            }

            // 把嵌套预合成图层缩放成适合当前合成（等比/按宽/按高）
            // unlock：勾了「包含锁定图层」时为 true —— 缩放也是属性写入，锁定图层同样写不进去。
            function mc_fitLayer(lyr, parentComp, opts, st, unlock) {
                var src = null;
                try { src = lyr.source; } catch (e) { src = null; }
                if (!(src instanceof CompItem)) { return; }
                var pw, ph, sw, sh;
                try {
                    var ppar = (typeof parentComp.pixelAspect === "number" && parentComp.pixelAspect > 0) ? parentComp.pixelAspect : 1;
                    var spar = (typeof src.pixelAspect === "number" && src.pixelAspect > 0) ? src.pixelAspect : 1;
                    pw = parentComp.width * ppar;
                    ph = parentComp.height * ppar;
                    sw = src.width * spar;
                    sh = src.height * spar;
                } catch (e2) { st.scaleFail++; return; }
                if (!(pw > 0) || !(ph > 0) || !(sw > 0) || !(sh > 0)) { st.scaleFail++; return; }

                var sx = pw / sw * 100, sy = ph / sh * 100;
                var scale;
                if (opts.fit === "适合合成") { scale = [sx, sy]; }
                else if (opts.fit === "适合宽度") { scale = [sx, sx]; }
                else if (opts.fit === "适合高度") { scale = [sy, sy]; }
                else { return; }

                var prop = mc_scaleProp(lyr);
                if (prop == null) { st.scaleFail++; return; }
                var lock = { wasLocked: false, failed: false };
                if (unlock === true) {
                    lock = mc_unlockForWrite(lyr, st);
                    if (lock.failed) { st.scaleFail++; return; }
                }
                try {
                    if (prop.numKeys > 0) {
                        var nk = prop.numKeys;
                        for (var k = 1; k <= nk; k++) {
                            var v = prop.keyValue(k);
                            var z = (v != null && v.length > 2) ? v[2] : 0;
                            prop.setValueAtTime(prop.keyTime(k), [scale[0], scale[1], z]);
                        }
                    } else {
                        prop.setValue([scale[0], scale[1], 0]);
                    }
                    st.scaled++;
                } catch (e3) { st.scaleFail++; } finally {
                    if (lock.wasLocked) { try { lyr.locked = true; } catch (eRl3) { } }
                }
            }

            // 对一个合成应用目标时长。
            //   isRoot = true：当前合成。它的时长**不动**（目标时长一般比它短，改短会把后面的
            //                  内容一并切掉），只改图层出点；而且只有它、且**没勾**「包含嵌套图层」
            //                  时才按时间轴选中状态过滤。
            //   minDur：调用方要求的「这个合成至少要有这么长」＝引用它的预合成图层的
            //           入点 + 目标时长（出点被源长度截断，源不够长那个图层就到不了目标时长）。
            // seen 记录已处理过的嵌套合成，避免重复/成环。
            function mc_apply(comp, opts, st, seen, minDur, isRoot) {
                var root = (isRoot === true);
                // 当前合成也记进 seen：万一有图层绕回来引用它（A → B → A），
                // 递归不会再把它当成「子合成」重跑一遍（既不会重复计数，
                // 也不会把当前合成的时长改掉 —— 当前合成的时长恒不动）。
                if (root) {
                    try { seen[comp.id] = true; } catch (eSeed) { }
                }
                // 当前合成：时间轴里选中了图层就只匹配选中的（一个都没选才全部）；
                // 子合成（root=false）：一律全部图层，不看它自己的选中状态。
                var layers = mc_targetLayers(comp, root);
                if (!root) {
                    // 子合成：目标时长就是它的新时长，但先要装得下它自己图层的出点
                    //（入点 + 目标时长）；只有入点靠后的合成才需要比目标时长更长。
                    var need = opts.target;
                    if (isFinite(minDur) && minDur > need) { need = minDur; }
                    var maxIn = mc_maxIn(comp);
                    if (maxIn > 0 && maxIn + opts.target > need) { need = maxIn + opts.target; }
                    mc_setCompDuration(comp, need, st);
                    st.comps++;
                }
                for (var i = 0; i < layers.length; i++) {
                    var lyr = layers[i];
                    var locked = false;
                    try { locked = lyr.locked; } catch (eL) { locked = false; }
                    if (locked && !opts.locked) { st.locked++; continue; }

                    var src = null;
                    try { src = lyr.source; } catch (eS) { src = null; }
                    if (src instanceof CompItem) {
                        // 只有勾了「包含嵌套图层」才进子合成（并顺带对齐它的时长）。
                        // 没勾时**一个字节都不碰子合成** —— 目标合成是时间轴里那个合成，
                        // 子合成是用户没选的东西，不能顺手改掉它（哪怕只是时长）。
                        if (opts.nested) {
                            var sid = null;
                            try { sid = src.id; } catch (eId) { sid = null; }
                            if (sid != null && seen[sid] !== true) {
                                seen[sid] = true;
                                var lin = 0;
                                try { lin = Number(lyr.inPoint); } catch (eLi) { lin = 0; }
                                if (!isFinite(lin) || lin < 0) { lin = 0; }
                                mc_apply(src, opts, st, seen, opts.target + lin, false);
                            }
                        }
                        if (opts.fit !== "关闭") { mc_fitLayer(lyr, comp, opts, st, opts.locked === true); }
                    }
                    mc_setLayerOut(lyr, opts.target, st, opts.locked === true);
                }
            }

            function mc_report(comp, opts, st) {
                var lines = [];
                lines.push(qcTf("完成：匹配 {0} 个图层，目标时长 {1}", [st.layers, mc_timecode(opts.target, comp.frameRate)]));
                // 目标时长不是从「选项」里那个来源来的（按住 Ctrl 时固定用合成时长）：
                // 说明一句，否则用户看到的目标时长与自己设的来源对不上会以为出了错
                if (opts.srcNote != null && opts.srcNote !== "") { lines.push(opts.srcNote); }
                if (st.comps > 0) { lines.push(qcT("嵌套预合成 ") + st.comps + qcT(" 个")); }
                if (st.scaled > 0) { lines.push(qcT("缩放嵌套图层 ") + st.scaled + qcT(" 个")); }
                if (st.locked > 0) { lines.push(qcT("跳过锁定图层 ") + st.locked + qcT(" 个")); }
                if (st.scaleFail > 0) { lines.push(qcT("缩放失败 ") + st.scaleFail + qcT(" 个")); }
                if (st.failed > 0) { lines.push(qcT("失败 ") + st.failed + qcT(" 个")); }
                if (st.errors.length > 0) { lines.push("", qcT("错误："), st.errors.join("\n")); }
                return lines.join("\n");
            }

            // 目标时长（秒）：三个来源都归一到这里算，动作与报告用的是同一个值。
            // · 当前时间：「指示器所在那一帧」也算进来 —— 目标是它的**下一帧边界**，
            //   即比指示器位置多 1 帧（否则结束点正好落在那一帧的开头，那一帧被切掉）。
            //   按帧序号算 (k+1)/fps，而不是 t + 1/fps：后者在部分帧率下会因浮点误差
            //   正好落到边界之下，多加的那一帧反而被丢掉。
            // · 合成时长：当前合成时长。
            // · 自定义：时:分:秒:帧（解析失败抛异常，由调用方提示）。
            function mc_targetDuration(comp, srcMode, customText) {
                if (srcMode === "当前时间") {
                    var t = 0, fps = 0;
                    try { t = Number(comp.time); } catch (eT) { t = 0; }
                    try { fps = Number(comp.frameRate); } catch (eF) { fps = 0; }
                    if (!isFinite(t) || t < 0) { t = 0; }
                    if (!isFinite(fps) || fps <= 0) { return t; }   // 帧率不可用：退回指示器位置
                    return (Math.round(t * fps) + 1) / fps;
                }
                if (srcMode === "自定义") { return cs_parseDuration(customText, comp.frameRate); }
                return comp.duration;
            }

            // mods：主面板按钮按下时读到的辅助键（qc_modKeys；直接调用时为 undefined）。
            //   mods.ctrl = true → 目标时长**本次**直接取「当前合成时长」（＝匹配到当前合成末端），
            //                      不看「选项」里的「目标时长来源」，也**不改**用户的设置 ——
            //                      走的是同一套匹配代码，只是把来源换掉，动作与报告用的是同一个值。
            function mc_doMatch(mods) {
                var modCtrl = (mods != null && mods.ctrl === true);
                ensureOptDlg();
                var comp = app.project.activeItem;
                if (!(comp instanceof CompItem)) { qc_alert(qcT("请先激活合成窗口")); return; }

                var srcMode = mc_drpText(myPal.grp.mcGrp.mcSrcGrp.mcSrcDrp);
                if (modCtrl) { srcMode = "合成时长"; }   // 「合成时长」＝ comp.duration＝合成末端
                var target = 0;
                try {
                    target = mc_targetDuration(comp, srcMode, myPal.grp.mcGrp.mcSrcGrp.mcCusTxt.text);
                } catch (eC) {
                    qc_alert(qcT("错误：") + eC.message);
                    return;
                }
                if (!(target > 0) || isNaN(target)) {
                    qc_alert(qcT("错误：目标时长必须大于 0，请把时间指示器移到需要的位置"));
                    return;
                }

                var opts = {
                    target: target,
                    nested: mc_optBool(myPal.grp.mcGrp.mcOptGrp.mcNestedChk, true),
                    locked: mc_optBool(myPal.grp.mcGrp.mcOptGrp.mcLockedChk, false),
                    fit: mc_drpText(myPal.grp.mcGrp.mcOptGrp.mcFitDrp),
                    srcNote: modCtrl ? qcT("目标时长＝当前合成时长（按住 Ctrl 点「匹配时长」）") : ""
                };

                var st = { layers: 0, comps: 0, scaled: 0, locked: 0, failed: 0, scaleFail: 0, unlocked: 0, errors: [] };
                var seen = {};
                tcd_savePrefs();
                app.beginUndoGroup(qcT("QuickComp - 匹配时长"));
                try {
                    // 当前合成：isRoot = true（它的时长不动；只有它才可能按时间轴选中过滤）
                    mc_apply(comp, opts, st, seen, target, true);
                } catch (e) {
                    st.errors.push(qcT("中止：") + e.toString());
                }
                try { app.endUndoGroup(); } catch (e2) { }

                var problem = (st.failed > 0 || st.scaleFail > 0 || st.errors.length > 0);
                qc_report(mc_report(comp, opts, st), problem);
            }

            // -------------------- 逐帧烘焙 --------------------
            // 以时间轴里选中关键帧的首尾为范围，把「有选中关键帧」的属性逐帧写成关键帧：
            //   · 范围＝选中关键帧的最小/最大时间；落在范围里的每一帧都写一个关键帧；
            //   · 目标＝本身有选中关键帧的属性，同图层上其它带动画的属性一律不动；
            //   · 先把所有目标属性的逐帧取值采样完，再统一写入 —— 属性之间互相引用的表达式
            //     不会因为写入顺序而取到「已经改过」的值；
            //   · 带表达式的目标属性：采样表达式结果 → 关闭表达式（保留表达式文本，可再打开）。
            //     关掉表达式后范围外的每一帧会回落到原关键帧动画，所以这类属性按**整段合成**
            //     烘焙，保证烘焙前后每一帧都一致；
            //   · 范围里的旧关键帧被逐帧关键帧取代，范围外的关键帧与插值原样保留；
            //   · 逐帧关键帧一律线性插值：帧与帧之间不再有缓动。
            // 单个属性最多烘焙的帧数：超过就跳过并写进报告（超长合成不至于把宿主卡死）。
            var BK_MAX_FRAMES = 20000;
            var BK_MAX_SKIPS = 20;    // 报告里最多列多少个「跳过」的属性

            // 叶子属性（真正存值的那种）才有逐帧烘焙的意义；属性组只是容器。
            function bk_isLeafProp(p) {
                var n = -1;
                try { n = Number(p.numProperties); } catch (eN) { n = -1; }
                return !(n >= 0);
            }

            // 能写进关键帧的值类型：数值 / 二维 / 三维 / 颜色 / 形状 / 文本。
            // 标记、自定义值、没有值这类属性没有可逐帧的取值，跳过。
            function bk_valueTypeOk(p) {
                var vt = null;
                try { vt = p.propertyValueType; } catch (eV) { return false; }
                if (vt == null) { return false; }
                var PV = null;
                try { PV = PropertyValueType; } catch (ePV) { PV = null; }
                if (PV == null) { return true; }   // 取不到枚举时交给写入侧的 try/catch
                return (vt === PV.OneD || vt === PV.TwoD || vt === PV.TwoD_SPATIAL ||
                        vt === PV.ThreeD || vt === PV.ThreeD_SPATIAL || vt === PV.COLOR ||
                        vt === PV.SHAPE || vt === PV.TEXT_DOCUMENT);
            }

            // 属性路径（「变换 · 位置」「效果 · 高斯模糊 · 模糊度」），报告里定位用。
            function bk_propPath(p) {
                var parts = [];
                var cur = p, guard = 0;
                while (cur != null && guard < 64) {
                    guard++;
                    var nm = "";
                    try { nm = String(cur.name); } catch (eN) { nm = ""; }
                    if (nm !== "") { parts.unshift(nm); }
                    var par = null;
                    try { par = cur.parentProperty; } catch (eP) { par = null; }
                    cur = par;
                }
                return parts.join(" · ");
            }

            // 递归收集一层里的全部叶子属性（属性组继续往下走）。
            function bk_walkProps(group, out) {
                var n = 0;
                try { n = Number(group.numProperties); } catch (eN) { n = 0; }
                for (var i = 1; i <= n; i++) {
                    var p = null;
                    try { p = group.property(i); } catch (eP) { p = null; }
                    if (p == null) { continue; }
                    var np = -1;
                    try { np = Number(p.numProperties); } catch (eNP) { np = -1; }
                    if (np >= 0) { bk_walkProps(p, out); }
                    else { out.push(p); }
                }
            }

            // 属性上是否有启用的表达式。
            function bk_hasExpr(p) {
                var on = false, ex = "";
                try { on = (p.expressionEnabled === true); } catch (eOn) { on = false; }
                try { ex = String(p.expression); } catch (eEx) { ex = ""; }
                return (on && ex !== "");
            }

            // 扫当前合成：找出有选中关键帧的属性，并算出选中关键帧的首尾范围。
            // 选中关键帧通常连图层一起选中；万一只选中了关键帧（图层没选中），退回整合成扫一遍。
            function bk_scanTargets(comp) {
                var scan = { targets: [], skipped: [], skippedMore: 0, selKeys: 0, start: 0, end: 0, haveRange: false };
                var layers = [];
                try { layers = comp.selectedLayers; } catch (eL) { layers = null; }
                if (layers == null || layers.length === 0) {
                    layers = [];
                    var nl = 0;
                    try { nl = Number(comp.numLayers); } catch (eNL) { nl = 0; }
                    for (var gy = 1; gy <= nl; gy++) { try { layers.push(comp.layer(gy)); } catch (eGy) { } }
                }
                for (var l = 0; l < layers.length; l++) {
                    var layer = layers[l];
                    var layerName = "";
                    try { layerName = String(layer.name); } catch (eName) { layerName = ""; }
                    var props = [];
                    bk_walkProps(layer, props);
                    for (var pi = 0; pi < props.length; pi++) {
                        var prop = props[pi];
                        var sel = null;
                        try { sel = prop.selectedKeys; } catch (eS) { sel = null; }
                        if (sel == null || sel.length === 0) { continue; }
                        var times = [];
                        for (var si = 0; si < sel.length; si++) {
                            var t = null;
                            try { t = Number(prop.keyTime(sel[si])); } catch (eT) { t = null; }
                            if (t == null || !isFinite(t)) { continue; }
                            times.push(t);
                        }
                        if (times.length === 0) { continue; }
                        scan.selKeys += times.length;
                        for (var ti = 0; ti < times.length; ti++) {
                            if (!scan.haveRange) {
                                scan.start = times[ti]; scan.end = times[ti]; scan.haveRange = true;
                            } else {
                                if (times[ti] < scan.start) { scan.start = times[ti]; }
                                if (times[ti] > scan.end) { scan.end = times[ti]; }
                            }
                        }
                        if (!bk_isLeafProp(prop)) { continue; }
                        var can = false;
                        try { can = (prop.canVaryOverTime === true); } catch (eCan) { can = false; }
                        if (!can) { continue; }
                        var path = bk_propPath(prop);
                        if (!bk_valueTypeOk(prop)) {
                            if (scan.skipped.length < BK_MAX_SKIPS) {
                                scan.skipped.push(qcTf("「{0}」{1}：值类型不支持逐帧烘焙", [layerName, path]));
                            } else { scan.skippedMore++; }
                            continue;
                        }
                        // 这个属性自己的全部关键帧起止（「按属性范围」用它；与选中范围无关）：
                        // 各个参数的首/末关键帧常常不在同一位置，统一按选中范围会长短不一。
                        var kn = 0;
                        try { kn = Number(prop.numKeys); } catch (eKn) { kn = 0; }
                        var keyStart = null, keyEnd = null;
                        if (kn > 0) {
                            try {
                                keyStart = Number(prop.keyTime(1));
                                keyEnd = Number(prop.keyTime(kn));
                            } catch (eKE) { keyStart = null; keyEnd = null; }
                        }
                        scan.targets.push({
                            layer: layer, layerName: layerName, path: path,
                            prop: prop, expr: bk_hasExpr(prop),
                            keyStart: keyStart, keyEnd: keyEnd
                        });
                    }
                }
                return scan;
            }

            // 要烘焙的帧时间：整段合成用 0 … 末帧，否则用选中范围里的帧。
            // 返回 { times } / { tooMany } / null（帧率或时长读不到）。
            function bk_frameTimes(comp, start, end, wholeComp) {
                var fd = 0;
                try { fd = Number(comp.frameDuration); } catch (eF) { fd = 0; }
                if (!(fd > 0)) { return null; }
                var f0 = 0, f1 = 0;
                if (wholeComp === true) {
                    var fps = 0, dur = 0;
                    try { fps = Number(comp.frameRate); } catch (eR) { fps = 0; }
                    try { dur = Number(comp.duration); } catch (eD) { dur = 0; }
                    if (!(fps > 0) || !(dur > 0)) { return null; }
                    var nFrames = Math.round(dur * fps);
                    if (!(nFrames > 1)) { return null; }
                    f0 = 0; f1 = nFrames - 1;
                } else {
                    f0 = Math.ceil(start / fd - 1e-6);
                    f1 = Math.floor(end / fd + 1e-6);
                }
                if (f0 < 0) { f0 = 0; }
                if (f1 < f0) { return null; }
                var count = f1 - f0 + 1;
                if (count > BK_MAX_FRAMES) { return { tooMany: count }; }
                var times = [];
                for (var f = f0; f <= f1; f++) { times.push(f * fd); }
                return { times: times, count: count };
            }

            // 逐帧烘焙的两个选项（控件读不到时用默认值：都开）：
            //   perProp = 每个属性按自己全部关键帧的首尾烘焙（不勾则统一按全部选中关键帧的首尾）
            //   dedup   = 烘焙完清理连续相同值的多余关键帧
            function bk_readOpts() {
                var o = { perProp: true, dedup: true };
                var g = null;
                try { g = myPal.grp.bkGrp; } catch (eG) { g = null; }
                if (g == null) { return o; }
                var c = null;
                try { c = g.bkOptGrp.bkScopeChk; } catch (eS) { c = null; }
                if (c != null) { o.perProp = (c.value === true); }
                try { c = g.bkOptGrp.bkDedupChk; } catch (eD) { c = null; }
                if (c != null) { o.dedup = (c.value === true); }
                return o;
            }

            // 两个关键帧的值是否视为「同一个值」：数值逐分量比，容差 1e-6；
            // 形状 / 文本这类对象值没有可比的分量，一律当作不同（不清理，宁可不删）。
            function bk_valEqual(a, b) {
                if (typeof a === "number" && typeof b === "number") {
                    return (Math.abs(a - b) <= 1e-6);
                }
                if (a == null || b == null || typeof a !== "object" || typeof b !== "object") {
                    return (a === b);
                }
                var la = 0, lb = 0;
                try { la = Number(a.length); } catch (eLA) { la = 0; }
                try { lb = Number(b.length); } catch (eLB) { lb = 0; }
                if (!(la > 0) || la !== lb || la > 16) { return false; }
                for (var i = 0; i < la; i++) {
                    var x = a[i], y = b[i];
                    if (typeof x === "number" && typeof y === "number") {
                        if (Math.abs(x - y) > 1e-6) { return false; }
                    } else if (x !== y) {
                        return false;
                    }
                }
                return true;
            }

            // 清理连续相同值的多余关键帧（画面逐帧不变，只是去掉冗余数据）：
            //   · 开头那段：前面没有别的关键帧 → 只留这段的**最后一个**（值从 0 起就恒定）；
            //   · 结尾那段：后面没有别的关键帧 → 只留这段的**第一个**（值一直恒定到末帧）；
            //   · 中间那段：只留**首尾两个**（保证这段区间里值恒定，两端的出入段插值不动）；
            //   · 整条属性同值（既是开头又是结尾）：只留一个。
            // 返回删除的关键帧个数。
            function bk_dedupeProp(p) {
                var n = 0;
                try { n = Number(p.numKeys); } catch (eN) { n = 0; }
                if (!(n > 1)) { return 0; }
                var vals = [];
                for (var i = 1; i <= n; i++) {
                    var v = null;
                    try { v = p.keyValue(i); } catch (eV) { return 0; }   // 读不到值就不动
                    vals.push(v);
                }
                var remove = [];
                var s = 1;
                while (s <= n) {
                    var e = s;
                    while (e < n && bk_valEqual(vals[e - 1], vals[e])) { e++; }
                    if (e > s) {
                        var k = 0;
                        if (s === 1 && e === n) {
                            for (k = s + 1; k <= e; k++) { remove.push(k); }
                        } else if (s === 1) {
                            for (k = s; k < e; k++) { remove.push(k); }
                        } else if (e === n) {
                            for (k = s + 1; k <= e; k++) { remove.push(k); }
                        } else {
                            for (k = s + 1; k < e; k++) { remove.push(k); }
                        }
                    }
                    s = e + 1;
                }
                // 从后往前删：下标不会被前面的删除顶掉
                var removed = 0;
                for (var r = remove.length - 1; r >= 0; r--) {
                    try { p.removeKey(remove[r]); removed++; } catch (eR) { }
                }
                return removed;
            }


            // 采样结果里不该出现 NaN / Infinity：写进去会变成坏关键帧。
            function bk_badNumber(v) {
                if (typeof v === "number") { return !isFinite(v); }
                if (v == null || typeof v !== "object") { return false; }
                var n = 0;
                try { n = Number(v.length); } catch (eL) { n = 0; }
                if (!(n > 0) || n > 16) { return false; }   // Shape / 文本这类对象没有 length
                for (var i = 0; i < n; i++) {
                    var x = v[i];
                    if (typeof x === "number" && !isFinite(x)) { return true; }
                }
                return false;
            }

            // 逐帧取值。表达式属性取「表达式算完」的值（第二个参数 false）。
            function bk_sampleProp(p, times) {
                var vals = [];
                for (var i = 0; i < times.length; i++) {
                    var v = null;
                    try { v = p.valueAtTime(times[i], false); } catch (eV) {
                        return { ok: false, why: qcTf("第 {0} 帧取值失败：{1}", [i + 1, eV.toString()]) };
                    }
                    if (v === undefined) { return { ok: false, why: qcT("属性没有值") }; }
                    if (bk_badNumber(v)) { return { ok: false, why: qcTf("第 {0} 帧取到非有限数值", [i + 1]) }; }
                    vals.push(v);
                }
                return { ok: true, values: vals };
            }

            // 找时间正好是 t 的关键帧下标（找不到返回 0）。写入前后都用它定位首尾关键帧。
            function bk_keyIndexAt(p, t) {
                var idx = 0;
                try { idx = Number(p.nearestKeyIndex(t)); } catch (eN) { return 0; }
                if (!(idx > 0)) { return 0; }
                var kt = null;
                try { kt = Number(p.keyTime(idx)); } catch (eT) { return 0; }
                if (kt == null || !isFinite(kt)) { return 0; }
                return (Math.abs(kt - t) <= 1e-4) ? idx : 0;
            }

            // 把一个关键帧的插值设成线性。inToo / outToo 控制改哪一侧：
            // 首尾关键帧朝外的一侧保持原插值，范围外的画面才不会被尾段截断改掉。
            function bk_setLinearKey(p, idx, inToo, outToo) {
                if (!(idx > 0)) { return; }
                var KIT = null;
                try { KIT = KeyframeInterpolationType; } catch (eK) { KIT = null; }
                if (KIT == null || KIT.LINEAR == null) { return; }
                var inT = KIT.LINEAR, outT = KIT.LINEAR;
                if (!inToo) {
                    try { inT = p.keyInInterpolationType(idx); } catch (eI) { inT = KIT.LINEAR; }
                }
                if (!outToo) {
                    try { outT = p.keyOutInterpolationType(idx); } catch (eO) { outT = KIT.LINEAR; }
                }
                try { p.setInterpolationTypeAtKey(idx, inT, outT); } catch (eSet) { }
            }

            // 写一个属性的逐帧关键帧：先删范围里的旧关键帧，再一次写入整排，最后统一线性插值。
            // 返回 { ok, why, exprOff }；失败时把表达式恢复回去，画面保持原样。
            function bk_writeProp(p, times, values, isExpr) {
                var out = { ok: false, why: "", exprOff: false };
                var hadExpr = false;
                if (isExpr === true) {
                    try { hadExpr = (p.expressionEnabled === true); } catch (eOn) { hadExpr = false; }
                    // 带表达式的属性有的宿主不允许加关键帧：先关掉表达式再写，写失败再打开。
                    try { p.expressionEnabled = false; } catch (eOff) { }
                }
                var t0 = times[0], t1 = times[times.length - 1];
                var hadFirst = (bk_keyIndexAt(p, t0) > 0);
                var hadLast = (bk_keyIndexAt(p, t1) > 0);
                try {
                    // 范围里的旧关键帧全部删掉：中间任何旧关键帧都会和逐帧关键帧抢插值。
                    var nk = 0;
                    try { nk = Number(p.numKeys); } catch (eK) { nk = 0; }
                    for (var k = nk; k >= 1; k--) {
                        var kt = null;
                        try { kt = Number(p.keyTime(k)); } catch (eT) { kt = null; }
                        if (kt == null || !isFinite(kt)) { continue; }
                        if (kt > t0 + 1e-6 && kt < t1 - 1e-6) {
                            try { p.removeKey(k); } catch (eR) { }
                        }
                    }
                    if (typeof p.setValuesAtTimes === "function") {
                        p.setValuesAtTimes(times, values);
                    } else {
                        for (var i = 0; i < times.length; i++) { p.setValueAtTime(times[i], values[i]); }
                    }
                    // 逐帧关键帧：中间一律线性；首尾朝外那一侧保持原插值。
                    // 范围里的旧关键帧已删干净，所以写入后的逐帧关键帧在时间轴上连续：
                    // 只定位一次首帧、其余按下标顺推（逐帧 nearestKeyIndex 是 O(n²)，长合成会卡）。
                    var iFirst = bk_keyIndexAt(p, t0);
                    for (var j = 0; j < times.length; j++) {
                        var idx = 0;
                        if (iFirst > 0) {
                            idx = iFirst + j;
                            var kt2 = null;
                            try { kt2 = Number(p.keyTime(idx)); } catch (eKT) { kt2 = null; }
                            if (kt2 == null || Math.abs(kt2 - times[j]) > 1e-4) {
                                idx = bk_keyIndexAt(p, times[j]); // 宿主没按顺序排时退回逐个定位
                            }
                        } else {
                            idx = bk_keyIndexAt(p, times[j]);
                        }
                        if (!(idx > 0)) { continue; }
                        var inToo = true, outToo = true;
                        if (j === 0 && hadFirst) { inToo = false; }
                        if (j === times.length - 1 && hadLast) { outToo = false; }
                        bk_setLinearKey(p, idx, inToo, outToo);
                    }
                    out.ok = true;
                    out.exprOff = (hadExpr === true);
                } catch (eW) {
                    out.why = eW.toString();
                    if (hadExpr) { try { p.expressionEnabled = true; } catch (eRe) { } }
                }
                return out;
            }

            // 锁定图层要先临时解锁才能写属性（直接写：宿主不报错，值也不变）。
            function bk_unlockLayer(layer, locks) {
                var res = { wasLocked: false, failed: false };
                try { res.wasLocked = (layer.locked === true); } catch (eL) { res.wasLocked = false; }
                if (!res.wasLocked) { return res; }
                try { layer.locked = false; } catch (eU) { res.failed = true; return res; }
                var still = false;
                try { still = (layer.locked === true); } catch (eS) { still = false; }
                if (still) { res.failed = true; return res; }
                locks.push(layer);
                return res;
            }

            function bk_restoreLocks(locks) {
                for (var i = 0; i < locks.length; i++) {
                    try { locks[i].locked = true; } catch (eL) { }
                }
            }

            // 秒 → 时:分:秒:帧（报告里的范围用）
            function bk_timeText(comp, t) {
                var fps = 25;
                try { var r = Number(comp.frameRate); if (r > 0) { fps = r; } } catch (eF) { }
                return mc_timecode(t, fps);
            }

            // 报告里的一条属性明细。dedupRemoved：这个属性烘焙后被清掉的重复关键帧数。
            function bk_jobLine(job, dedupRemoved) {
                var suffix = (job.expr === true) ? qcT("（表达式已关闭 · 整段合成）") : "";
                var line = qcTf("「{0}」{1}：{2} 个关键帧{3}",
                    [job.layerName, job.path, job.times.length, suffix]);
                var rm = Number(dedupRemoved);
                if (isFinite(rm) && rm > 0) { line += qcTf("，清理 {0} 个重复", [rm]); }
                return line;
            }

            // 报告文本：成功静默（只落到报告文件），失败才弹窗。
            //   perProp      = true 时范围行改说「每个属性按自己全部关键帧的首尾」；
            //   dedupOn      = 勾了「清理重复」（没删掉东西也报一行，便于确认选项生效）；
            //   dedupRemoved = 一共清掉多少个重复关键帧。
            function bk_report(comp, rangeTimes, perProp, baked, keys, exprOff,
                               dedupOn, dedupRemoved, doneLines, failed, skipped, skippedMore) {
                var lines = [];
                var compName = "";
                try { compName = String(comp.name); } catch (eN) { compName = ""; }
                lines.push(qcTf("逐帧烘焙（v{0}）：烘焙 {1} 个属性，共 {2} 个关键帧",
                    [tcd_version, baked, keys]));
                if (perProp === true) {
                    lines.push(qcTf("合成「{0}」· 范围：每个属性按自己全部关键帧的首尾", [compName]));
                } else if (rangeTimes != null && rangeTimes.length >= 2) {
                    lines.push(qcTf("合成「{0}」· 范围 {1} – {2}（{3} 帧）",
                        [compName, bk_timeText(comp, rangeTimes[0]),
                         bk_timeText(comp, rangeTimes[rangeTimes.length - 1]), rangeTimes.length]));
                } else {
                    lines.push(qcTf("合成「{0}」", [compName]));
                }
                var i = 0;
                for (i = 0; i < doneLines.length && i < 30; i++) { lines.push("· " + doneLines[i]); }
                if (doneLines.length > 30) { lines.push(qcTf("… 另有 {0} 个属性已写入", [doneLines.length - 30])); }
                if (exprOff > 0) {
                    lines.push(qcTf("带表达式的 {0} 个属性按整段合成烘焙：关掉表达式后范围外画面才不会变",
                        [exprOff]));
                }
                if (dedupOn === true) {
                    lines.push(qcTf("清理重复关键帧：共删除 {0} 个", [dedupRemoved]));
                }
                var skippedTotal = skipped.length + skippedMore;
                if (skippedTotal > 0) {
                    lines.push(qcTf("跳过 {0} 个属性：", [skippedTotal]));
                    for (i = 0; i < skipped.length && i < 10; i++) { lines.push("· " + skipped[i]); }
                    if (skippedTotal > 10) {
                        lines.push(qcTf("… 另有 {0} 个", [skippedTotal - 10]));
                    }
                }
                if (failed.length > 0) {
                    lines.push(qcTf("失败 {0} 个：", [failed.length]));
                    for (i = 0; i < failed.length && i < 10; i++) { lines.push("· " + failed[i]); }
                    if (failed.length > 10) { lines.push(qcTf("… 另有 {0} 个", [failed.length - 10])); }
                }
                return lines.join("\n");
            }

            // 逐帧烘焙主入口：扫目标 → 先全部采样 → 再统一写入 → 需要时清理重复 → 汇总报告。
            function bk_doBake() {
                var comp = app.project.activeItem;
                if (!(comp instanceof CompItem)) { qc_alert(qcT("请先激活合成窗口")); return; }
                var scan = bk_scanTargets(comp);
                if (scan.selKeys === 0) { qc_alert(qcT("请先在时间轴里选中要烘焙的关键帧")); return; }
                if (scan.targets.length === 0) { qc_alert(qcT("选中关键帧的属性都不支持逐帧烘焙")); return; }
                var fd = 0;
                try { fd = Number(comp.frameDuration); } catch (eF) { fd = 0; }
                if (!(fd > 0)) { qc_alert(qcT("读不到合成帧率，无法逐帧烘焙")); return; }
                ensureOptDlg();
                var bkOpts = bk_readOpts();
                var f0 = Math.ceil(scan.start / fd - 1e-6);
                var f1 = Math.floor(scan.end / fd + 1e-6);
                if (f0 < 0) { f0 = 0; }
                var rangeTimes = [];
                for (var f = f0; f <= f1; f++) { rangeTimes.push(f * fd); }
                // 统一范围模式下范围不足两帧就没意义；「按属性范围」模式看每个属性自己的关键帧跨度
                if (bkOpts.perProp !== true && (f1 - f0) < 1) {
                    qc_alert(qcT("选中的关键帧不足两帧，请至少选中不同两帧上的关键帧")); return;
                }

                var jobs = [], failed = [];
                var skipped = scan.skipped.slice(0);
                var skippedMore = scan.skippedMore;
                var exprJobs = 0;
                // ① 只读采样阶段：所有取值都在「还没写任何关键帧」时算出来。
                for (var i = 0; i < scan.targets.length; i++) {
                    var tg = scan.targets[i];
                    var isExpr = (tg.expr === true);
                    // 帧时间一律由 bk_frameTimes() 算：上限检查只在那里，直接复用 rangeTimes
                    // 会绕过 BK_MAX_FRAMES（超长范围会真的写进去几万个关键帧）。
                    var ft = null;
                    if (isExpr === true) {
                        // 表达式属性始终整段合成（关掉表达式后范围外画面才不会变）
                        ft = bk_frameTimes(comp, 0, 0, true);
                    } else if (bkOpts.perProp === true) {
                        // 每个属性按自己全部关键帧的首尾烘焙；自己的跨度不足两帧就跳过这一项
                        ft = bk_frameTimes(comp, tg.keyStart, tg.keyEnd, false);
                        if (ft != null && ft.times != null && ft.times.length < 2) {
                            if (skipped.length < BK_MAX_SKIPS) {
                                skipped.push(qcTf("「{0}」{1}：关键帧不足两帧，跳过",
                                    [tg.layerName, tg.path]));
                            } else { skippedMore++; }
                            continue;
                        }
                    } else {
                        ft = bk_frameTimes(comp, scan.start, scan.end, false);
                    }
                    if (ft == null) {
                        failed.push(qcTf("「{0}」{1}：读不到合成帧率或时长", [tg.layerName, tg.path]));
                        continue;
                    }
                    if (ft.tooMany != null) {
                        if (skipped.length < BK_MAX_SKIPS) {
                            skipped.push(qcTf("「{0}」{1}：{2} 帧超过上限 {3}",
                                [tg.layerName, tg.path, ft.tooMany, BK_MAX_FRAMES]));
                        } else { skippedMore++; }
                        continue;
                    }
                    var smp = bk_sampleProp(tg.prop, ft.times);
                    if (smp.ok !== true) {
                        failed.push(qcTf("「{0}」{1}：{2}", [tg.layerName, tg.path, smp.why]));
                        continue;
                    }
                    jobs.push({
                        layer: tg.layer, layerName: tg.layerName, path: tg.path, prop: tg.prop,
                        expr: isExpr, times: ft.times, values: smp.values
                    });
                    if (isExpr) { exprJobs++; }
                }
                if (jobs.length === 0) {
                    qc_report(bk_report(comp, rangeTimes, bkOpts.perProp, 0, 0, exprJobs,
                        bkOpts.dedup, 0, [], failed, skipped, skippedMore), true);
                    return;
                }

                // ② 写入阶段：锁定图层临时解锁 → 一个撤销组里写完 → 锁回 → 需要时清理重复。
                var locks = [];
                var doneLines = [];
                var baked = 0, keys = 0, exprOff = 0, dedupRemoved = 0;
                var undoOpen = false;
                try { app.beginUndoGroup(qcT("QuickComp - 逐帧烘焙")); undoOpen = true; } catch (eUg) { undoOpen = false; }
                try {
                    for (var j = 0; j < jobs.length; j++) {
                        var job = jobs[j];
                        var lock = bk_unlockLayer(job.layer, locks);
                        if (lock.failed === true) {
                            failed.push(qcTf("「{0}」{1}：图层锁定且无法解锁", [job.layerName, job.path]));
                            continue;
                        }
                        var wr = bk_writeProp(job.prop, job.times, job.values, job.expr);
                        if (wr.ok !== true) {
                            failed.push(qcTf("「{0}」{1}：{2}", [job.layerName, job.path, wr.why]));
                            continue;
                        }
                        baked++;
                        keys += job.times.length;
                        if (wr.exprOff === true) { exprOff++; }
                        // 清理重复关键帧：在同一个撤销组里做，Ctrl+Z 一次全回
                        var rmN = 0;
                        if (bkOpts.dedup === true) {
                            try { rmN = bk_dedupeProp(job.prop); } catch (eDd) { rmN = 0; }
                            dedupRemoved += rmN;
                        }
                        doneLines.push(bk_jobLine(job, rmN));
                    }
                } catch (eAll) {
                    failed.push(qcT("中止：") + eAll.toString());
                } finally {
                    // 撤销组只在**确实开过**的情况下关：begin 抛异常时不能去关别人的组
                    if (undoOpen) { try { app.endUndoGroup(); } catch (eEnd) { } }
                    bk_restoreLocks(locks);
                }

                var txt = bk_report(comp, rangeTimes, bkOpts.perProp, baked, keys, exprOff,
                    bkOpts.dedup, dedupRemoved, doneLines, failed, skipped, skippedMore);
                if (failed.length > 0) {
                    var alertTxt = qcTf("{0}（v{1}）：{2} 个属性未能烘焙",
                        [qcT("逐帧烘焙"), tcd_version, failed.length]);
                    alertTxt += "\n· " + failed.slice(0, 8).join("\n· ");
                    qc_report(txt, true, alertTxt);
                } else {
                    qc_report(txt, false);
                }
            }

            // -------------------- 结果汇报策略 --------------------
            // 「成功静默、出错才提示」：按钮正常完成（无失败/错误/警告）时不弹窗打扰，
            // 只有不符合预期的情况才提示（提示框见 qc_alert：自绘深色紧凑小窗）。
            // 报告文本一律留存（myPal.qcLastReport），不弹窗时也能被自检/排查读取。
            // 裁剪合成三个动作传进来的是「真失败」（结果里的 fail），成功、
            // 走了回退、尺寸未变化、有跳过图层这些一律只写报告，不再弹窗。
            // alertTxt：弹窗里显示的那份文案。不给就和报告同文（老行为）。
            // 裁剪那三个动作会传**只列失败项**的短文案：报告是给人排查的（写进文件），
            // 弹窗只需要回答「哪个失败了、为什么」，一屏读完。
            function qc_report(txt, hasProblem, alertTxt) {
                try { myPal.qcLastReport = txt; } catch (e) { }
                // 报告同时落一份到临时文件 —— 「成功不弹窗」时用户也能自己看到完整结果
                //（排查「选项勾了没生效」这类问题时，让人把这份文件发回来即可，不用靠猜）
                try {
                    var rf = new File(Folder.temp.fsName + "/QuickComp_报告.txt");   // 文件名不随语言变（文档与自检脚本都按这个名字找）
                    rf.encoding = "UTF-8";
                    rf.open("w");
                    rf.write("QuickComp v" + tcd_version + " " + (new Date()).toString() + "\r\n\r\n" + txt + "\r\n");
                    rf.close();
                } catch (eW) { }
                if (hasProblem) { qc_alert((alertTxt != null && alertTxt !== "") ? alertTxt : txt); }
            }

            // 失败弹窗的文案：标题 + 「哪个失败了、为什么」逐条列出（完整报告仍在文件里）
            function qc_failAlert(title, fails, failLines) {
                var t = qcTf("{0}（v{1}）：{2} 个合成未能完成", [title, tcd_version, fails]);
                var list = (failLines == null) ? [] : failLines;
                if (list.length > 0) {
                    t += "\n· " + list.slice(0, 8).join("\n· ");
                    if (list.length > 8) { t += qcTf("\n… 另有 {0} 个", [list.length - 8]); }
                }
                return t;
            }

            // 从一条合成明细里取出「失败原因」的那一行：
            // · 明细块里往往先是成功/尺寸那行，问题在后面 —— 所以**优先取最后一条 ⚠**（那才是问题本身）；
            // · 没有 ⚠（例如「没有可裁剪的内容」）就用第一行，并把紧跟的那行（「跳过 1 个：X（已关闭显示）」
            //   —— 它才是真正的原因）一并带上；
            // · 顺手把「（见下方错误项）」这类指路语去掉 —— 弹窗里没有那份清单。
            function qc_failReason(line) {
                var parts = String(line == null ? "" : line).split("\n");
                for (var i = parts.length - 1; i >= 0; i--) {
                    var t = parts[i].replace(/^\s+/, "");
                    if (t.indexOf("⚠") === 0) {
                        return t.replace(/（[^（）]*错误项[^（）]*）/g, "").replace(/\([^()]*error[^()]*\)/gi, "").replace(/\s+$/, "");
                    }
                }
                var first = (parts.length > 0) ? parts[0] : "";
                if (parts.length > 1) {
                    var extra = parts[parts.length - 1].replace(/^\s+/, "");
                    if (extra !== "" && extra !== first) { return first + qcT("；") + extra; }
                }
                return first;
            }

            // ---------------- 官方「预合成」（**合并**那条路走这里）----------------
            // AE 自己就有这件事：图层 > 预合成（Ctrl+Shift+C）—— 把选中的图层整体搬进一个新建的合成。
            // 这里走它的脚本接口 LayerCollection.precompose()，也就是**官方实现本身**：
            // 父子级、轨道遮罩、效果、遮罩、表达式、3D、时间位置全部按 AE 自己的语义处理，
            // 不经过脚本的复制 / 重建 / 回退那一套（那些是脚本自己那条路才需要的）。
            // 与菜单命令的唯一差别：名字由脚本给（菜单命令是弹窗问）。
            // 什么时候走这条：「选项」里的方式选了**合并**，或者按住 Ctrl 把当前方式**取反**成合并
            //（逐个 + Ctrl）。逐个那条路（含合并 + Ctrl）仍是脚本自己的打包。
            // 返回 { ok, comp, layer, count, why }：
            //   ok=true  = 官方那一步已经做完（comp 里确实多了新合成）—— 之后不许再退回脚本那条路，
            //              否则会打第二个包；layer=null 时只是没找到新预合成图层（按边界裁剪要靠它选中）。
            //   ok=false = 什么都没做（接口不存在 / 抛异常），why 里是原因。
            function pre_official(comp, layers, name) {
                var out = { ok: false, comp: null, layer: null, count: 0, why: "" };
                if (typeof comp.layers.precompose !== "function") {
                    out.why = qcT("这个 AE 版本没有官方预合成接口（LayerCollection.precompose）");
                    return out;
                }
                var idx = [];
                for (var i = 0; i < layers.length; i++) {
                    var n = 0;
                    try { n = layers[i].index; } catch (eIx) { n = 0; }
                    if (n > 0) { idx.push(n); }
                }
                if (idx.length === 0) { out.why = qcT("读不到要搬走的图层序号"); return out; }
                idx.sort(function (a, b) { return a - b; }); // 图层序号 1 = 最上层
                var newComp = null;
                try {
                    // 第三个参数 true = 「将所有属性移入新合成」（多重选中时只能是它）
                    newComp = comp.layers.precompose(idx, name, true);
                } catch (ePC) { out.why = ePC.toString(); return out; }
                if (newComp == null) { out.why = qcT("官方预合成没有返回新合成"); return out; }
                out.ok = true;
                out.comp = newComp;
                out.count = idx.length;
                // 搬完把新预合成图层选中：「Alt 按图层边界裁」就是按「时间轴上选中的合成图层」取目标的
                var srcId = null;
                try { srcId = newComp.id; } catch (eId) { srcId = null; }
                var pre = null;
                for (var k = 1; k <= comp.numLayers; k++) {
                    var L = null, s = null, same = false;
                    try { L = comp.layer(k); } catch (eL) { continue; }
                    try { s = L.source; } catch (eS) { continue; }
                    if (s == null || !(s instanceof CompItem)) { continue; }
                    try { same = (srcId != null && s.id === srcId); } catch (eSame) { same = false; }
                    if (same) { pre = L; break; }
                }
                out.layer = pre;
                if (pre == null) {
                    out.why = qcT("官方预合成之后找不到新生成的那个预合成图层");
                    return out;
                }
                for (var q = 1; q <= comp.numLayers; q++) { try { comp.layer(q).selected = false; } catch (eD) { } }
                try { pre.selected = true; } catch (eSel) { }
                return out;
            }

            // 建完之后的收尾（两条创建路都走这里）：按辅助键裁一次，把明细并进同一份报告。
            // 参数：baseMsg = 创建那一步的报告；hasProbIn = 创建那一步是否已算失败；
            //       cropMode = "" 不裁 / "once" 单帧（Shift）/ "full" 全片（Alt）；
            //       madeSomething = 这次真的建出预合成了（没建成就不裁）。
            // 两个裁剪都走**同一个执行体形状**（ac_cropOnce / ac_fullCropOnce：只返回结果，
            // 不弹窗、不写报告），所以这里也只需要一套汇报逻辑。
            // 返回 { msg, hasProb, alertTxt }，由调用方交给 qc_report（弹窗机会只留一次）。
            // 裁剪这一路抛异常也绝不能吞掉上面那份报告（合成此时已经建好），所以失败也要变成
            // 报告里的一行 + 一个失败计数。
            function pre_cropAfterCreate(baseMsg, hasProbIn, cropMode, madeSomething) {
                var msg = baseMsg;
                var hasProb = (hasProbIn === true);
                var alertTxt = null;
                var isFull = (cropMode === "full");
                var title = isFull ? qcT("全片") : qcT("单帧");
                var crop = null;
                if ((cropMode === "once" || isFull) && madeSomething === true) {
                    try { crop = isFull ? ac_fullCropOnce() : ac_cropOnce(); }
                    catch (eCrop) {
                        var cropWhy = (isFull ? qcT("自动全片裁剪未能执行：") : qcT("自动单帧裁剪未能执行：")) + eCrop.message;
                        crop = { msg: cropWhy, fails: 1, failLines: [cropWhy] };
                    }
                    if (crop == null) {
                        var noTgt = (isFull ? qcT("自动全片裁剪未能执行：") : qcT("自动单帧裁剪未能执行：")) +
                            qcT("未找到可裁剪的目标合成");
                        crop = { msg: noTgt, fails: 1, failLines: [noTgt] };
                    }
                }
                if (crop != null) {
                    msg += "\n\n" + (isFull ? qcT("已按图层边界裁剪（全片）：") : qcT("已按图层边界裁剪（单帧）：")) +
                        "\n" + crop.msg;
                    if (crop.fails > 0) {
                        // 裁剪失败要单独成篇（哪条合成 + 原因）；创建那边也有问题时退回整篇报告，
                        // 宁可让用户多滚一屏，也不要把任何一边的失败藏起来
                        if (hasProb !== true) { alertTxt = qc_failAlert(title, crop.fails, crop.failLines); }
                        hasProb = true;
                    }
                }
                return { msg: msg, hasProb: hasProb, alertTxt: alertTxt };
            }

            // -------------------- 主功能：批量预合成 --------------------
            // mods：主面板按钮按下时读到的辅助键（qc_modKeys；直接调用时为 undefined）。
            //   mods.ctrl  = true → 走 AE **官方的预合成**（LayerCollection.precompose）：选中图层打成一个合成
            //   mods.shift = true → 建完按**单帧**裁一次（合成尺寸 = 所选图层在当前时间的边界）
            //   mods.alt   = true → 建完按**全片**裁一次（整个时段的内容都不被截断）
            function bpc_doPreComp(mods) {
                var modCtrl = (mods != null && mods.ctrl === true);
                var modAlt = (mods != null && mods.alt === true);
                var modShift = (mods != null && mods.shift === true);
                // 裁剪方式：Shift = 单帧、Alt = 全片；两个一起按 = 全片
                //（全片管的是整个时段、内容一定不会被切掉，单帧那点更紧的边界让位给它）
                var cropMode = modAlt ? "full" : (modShift ? "once" : "");
                // 选项窗口为按需重建：先确保存在（读取 preGrp 前必须）
                ensureOptDlg();
                var comp = app.project.activeItem;
                if (!(comp instanceof CompItem)) { qc_alert(qcT("请先激活合成窗口")); return; }

                var selLayers = getSelLayers(comp);
                if (selLayers.length === 0) { qc_alert(qcT("请在时间轴选中图层")); return; }

                var skippedLocked = 0;
                var targets = [];
                for (var i = 0; i < selLayers.length; i++) {
                    if (selLayers[i].locked) { skippedLocked++; } else { targets.push(selLayers[i]); }
                }
                if (targets.length === 0) {
                    qc_alert(qcT("选中的图层均已锁定，无法预合成"));
                    return;
                }

                var baseName = myPal.grp.preGrp.nameGrp.preTxt.text;
                if (baseName.replace(/\s/g, "") === "") baseName = "PreComp";

                // 方式：「选项」里的逐个 / 合并；按住 Ctrl/Cmd ＝ 把它**取反**（逐个 ↔ 合并）。
                // 于是 Ctrl 在两种设置下都换到另一边：逐个 + Ctrl = 合并（走官方预合成），
                // 合并 + Ctrl = 逐个（走脚本自己的打包）。
                var wantMerge = ((myPal.grp.preGrp.modeGrp2.rbMerge.value === true) !== modCtrl);

                // ---------- 方式是「合并」时：交给 AE 官方的「预合成」----------
                // 「选项」里选了合并、或者按住 Ctrl 把当前方式取反成合并（逐个 + Ctrl）——两种都走这里。
                // 官方那一步做完就结束（不再走下面脚本自己那套打包）—— 它自己就是一个撤销步骤，
                // 所以这条路上**不开脚本的撤销组**，与直接按菜单的预合成一致。
                // 官方那一路没成（这个 AE 版本没有那个接口 / 抛异常）时，下面的脚本打包照旧接手：
                // wantMerge 还是 true，走的就是脚本那套合并；原因写进报告，绝不静默换实现。
                var officialWhy = "";
                if (wantMerge) {
                    tcd_savePrefs();
                    var off = pre_official(comp, targets, baseName);
                    if (off.ok === true) {
                        var newName = baseName;
                        try { newName = off.comp.name; } catch (eN) { }
                        var oMsg = qcTf("官方预合成完成：新合成「{0}」，搬入 {1} 个图层", [newName, off.count]);
                        if (skippedLocked > 0) { oMsg += qcT("，跳过锁定图层 ") + skippedLocked + qcT(" 个"); }
                        // 找不到新预合成图层时如实说一句：下面那步「按边界裁」就是靠它选中的
                        if (off.layer == null) { oMsg += "\n" + off.why; }
                        var oFin = pre_cropAfterCreate(oMsg, (off.layer == null), cropMode, (off.layer != null));
                        qc_report(oFin.msg, oFin.hasProb, oFin.alertTxt);
                        return;
                    }
                    officialWhy = off.why;
                }

                // 「份数」不再作用于本功能（该控件已搬进「复制」面板、只给复制用），
                // 所以这里不再读它、也不再做「份数无效」的校验 —— 本功能恒定「每个目标一个预合成」。
                // 原来那套多份逻辑（合并模式下为每份副本各打一个包 / 逐个模式下先复制源图层再打包）
                // 随之删除，见下面两个分支。

                tcd_savePrefs();
                app.beginUndoGroup("QuickComp");
                var ok = 0, fail = 0;
                var made = [];
                var lastErr = "";
                pre_bindStatReset(); // 父级重绑统计（每次点「创建合成」重新计）
                var useLayerName = myPal.grp.preGrp.nameGrp.chkLayerName.value;
                // 走到脚本这条路上时：wantMerge = 官方那一路没成（用脚本那套合并兜住），否则逐个。
                var isMerge = wantMerge;
                var trim = myPal.grp.preGrp.modeGrp2.chkTrim.value;

                // 结构记录（父子级 / 轨道遮罩 / 显示开关）必须在**动手之前一次性**做完：
                // 逐个模式下每个图层各打一个包，包与包之间会互相搬走图层（后一个包里，父级或遮罩层
                // 可能已经变成替身预合成图层了），先记才不会互相打断。
                // 每个包再把它自己那部分「换算成包内记录」（pre_localizeRecs）：引用对象在这个包里
                // 就在新合成内部重建，不在这个包里（含「被打进了别的包」）就按外部引用交给预合成图层承接。
                // 同时把目标图层的**名称 + id 两个原始值**记下来（targetRecs）：AE 的 Layer 引用不能跨
                // 图层栈变动持有 —— 逐个模式下第一个包就已经 copyToComp / 增删 / 移动过图层，从第二个包
                // 开始手里那份引用可能已经解析到**别的图层**（症状：只有第一个图层挂上了、
                // 或存的引用被解析成了副本自身）。所以要现场重取。
                var allRecs = pre_structure(targets, comp);
                var allIdx = [];
                var targetRecs = [];
                for (var ai = 0; ai < targets.length; ai++) {
                    allIdx.push(ai);
                    targetRecs.push({ name: pre_layerName(targets[ai]), id: unpc_layerId(targets[ai]) });
                }
                var packs = [];

                if (isMerge) {
                    // 合并模式：把选中的所有图层打包进**一个**预合成
                    // 原来这里是「按份数循环，每份副本各打一个包」；份数不再作用于本功能，
                    // 所以只剩一个包。名称也不再走 nextCopyName(baseName, 0)（那对 c=0 是恒等返回，
                    // 直接写 baseName 等价）。
                    var pre = null;
                    var liveL = [], liveR = [];
                    for (var m = 0; m < targetRecs.length; m++) {
                        var lm = unpc_findLayer(comp, targetRecs[m].name, targetRecs[m].id);
                        if (lm == null) { continue; }
                        liveL.push(lm);
                        liveR.push(pre_localizeRecs(allRecs, [m])[0]);
                    }
                    var pk = { recs: liveR };
                    if (liveL.length > 0) {
                        try {
                            pre = packLayers(comp, liveL, baseName, trim, pk);
                        } catch (e) { pre = null; lastErr = e.toString(); }
                    } else {
                        lastErr = qcT("找不到要打包的图层");
                    }
                    packs.push(pk);
                    if (pre) { ok++; made.push(pre); } else { fail += targets.length; }
                } else {
                    // 逐个图层模式：每个图层单独打包
                    // 同合并模式 —— 不再按份数复制源图层、不再跨副本编号。
                    // 名称规则保持原 c=0 那一档：跟随图层名用图层名（已是预合成则加 _1、_2… 后缀），
                    // 否则用「基础名_序号」（序号按目标图层在本次选择里的位次，从 1 开始）。
                    for (var i = 0; i < targets.length; i++) {
                        // 现场重取：前面的包已经 copyToComp / 增删 / 移动过图层，那份存下来的旧引用不可信
                        var lyr = unpc_findLayer(comp, targetRecs[i].name, targetRecs[i].id);
                        var pk2 = { recs: pre_localizeRecs(allRecs, [i]) };
                        if (lyr == null) {
                            lastErr = qcT("找不到要打包的图层「") + targetRecs[i].name + qcT("」");
                            packs.push(pk2);
                            fail++;
                            continue;
                        }
                        var name = useLayerName ? preCompName(lyr.name, lyr) : (baseName + "_" + (i + 1));
                        var pre2 = null;
                        try {
                            pre2 = packLayers(comp, [lyr], name, trim, pk2);
                        } catch (e) { pre2 = null; lastErr = e.toString(); }
                        packs.push(pk2);
                        if (pre2) { ok++; made.push(pre2); } else { fail++; }
                    }
                }

                // 所有包都做完后统一收尾：接上父级重绑与外部轨道遮罩承接（详见 pre_finishPacks）
                pre_finishPacks(comp, packs);

                if (made.length > 0) {
                    for (var i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;
                    // 同样不能拿旧的 Layer 引用去选中：按名称/id 现场重取（见上面 targetRecs 的说明）
                    for (var i = 0; i < made.length; i++) {
                        var sl = pre_findById(comp, unpc_layerId(made[i]), pre_layerName(made[i]), true);
                        if (sl != null) { try { sl.selected = true; } catch (eSel) { } }
                    }
                }
                app.endUndoGroup();

                var msg = qcT("完成：成功 ") + ok + qcT(" 个");
                if (fail > 0) msg += qcT("，失败 ") + fail + qcT(" 个");
                if (skippedLocked > 0) msg += qcT("，跳过锁定图层 ") + skippedLocked + qcT(" 个");
                if (pre_bindStat.ok > 0) msg += qcT("，重新绑定原父级 ") + pre_bindStat.ok + qcT(" 个");
                if (pre_bindStat.linkOk > 0) msg += qcT("，重建新合成内部父子链接 ") + pre_bindStat.linkOk + qcT(" 处");
                if (pre_bindStat.matteOk > 0) msg += qcT("，重建轨道遮罩 ") + pre_bindStat.matteOk + qcT(" 处");
                if (pre_bindStat.carrierOk > 0) msg += qcT("，把外部父级变换搬进新合成 ") + pre_bindStat.carrierOk + qcT(" 处");
                if (pre_bindStat.carrierKeep > 0) {
                    msg += qcT("，新合成里用空层承载父级变换 ") + pre_bindStat.carrierKeep + qcT(" 组");
                    var keepWhy = [];
                    if (pre_bindStat.carrierKeepAnim > 0) { keepWhy.push(qcT("父级自己带关键帧 / 表达式，靠它跟随原动画")); }
                    if (pre_bindStat.carrierKeepHard > 0) { keepWhy.push(qcT("那几层的变换值反算不了，内容靠它留在原位（别删）")); }
                    if (keepWhy.length > 0) { msg += qcT("（") + keepWhy.join(qcT("；")) + qcT("）"); }
                }
                if (pre_bindStat.fallback > 0) {
                    msg += qcT("，") + pre_bindStat.fallback + qcT(" 个走了回退复制（AE 拒绝在撤销组里复制带父级 / 链接表达式的图层）");
                }
                if (fail > 0 && lastErr !== "") msg += qcT("\n\n错误信息：") + lastErr;
                // 新合成内部没能照原样重建（父子链接 / 轨道遮罩）时如实说清楚：预合成已经建好，
                // 打开新合成手动补一下就与原来一致
                if (pre_innerProblem()) {
                    msg += qcT("\n\n⚠ 新合成内部有 ") + pre_innerCount() +
                           qcT(" 处未能照原样重建：") + pre_bindStat.innerErrs.join(qcT("；")) +
                           qcT("\n（预合成已创建，请打开它手动确认）");
                }
                // 父级没绑回去（或绑了又撤）时如实说清楚：图层已经建好，手动挂一下即可
                if (pre_bindStat.fail > 0) {
                    msg += qcT("\n\n原父级未能重新绑定 ") + pre_bindStat.fail + qcT(" 个：") + pre_bindStat.errs.join(qcT("；")) +
                           qcT("\n（预合成已创建；为避免画面跳位已保持未挂状态，请手动设置父级）");
                }
                // 官方那一路先失败过（这个 AE 版本没有接口 / 抛异常）时，报告开头就写清楚
                // 这份结果是**脚本自己那套合并**做出来的，别让人以为走的是官方
                if (officialWhy !== "") {
                    msg = qcT("官方预合成未能完成（") + officialWhy + qcT("）：已改用脚本自己的合并") + "\n" + msg;
                }
                // Alt/Shift：建完按内容边界裁一次（两条创建路共用同一个收尾，见 pre_cropAfterCreate）
                var fin = pre_cropAfterCreate(msg,
                    (fail > 0 || pre_bindStat.fail > 0 || pre_innerProblem() || officialWhy !== ""),
                    cropMode, (made.length > 0));
                qc_report(fin.msg, fin.hasProb, fin.alertTxt);
            }

            // -------------------- 主功能：解除预合成 --------------------
            // 把选中的预合成图层（源为合成的图层）拆回当前合成。要点：
            // · 叠放顺序：子图层按源合成自顶向下的顺序整体插到预合成图层原位（源顶层仍是提取结果的最上层）
            // · 时间位置：按「源时间 0」映射还原（父合成位置 = 预合成图层的源时间0位置 + 子图层在源合成内的偏移），
            // 并沿用预合成图层的 In/Out 裁切（只收紧不放宽，避免超出素材长度）
            // · 变换：可选「控制空层保留」——新建空层承载预合成图层的变换，提取出的图层用
            // setParentWithJump 链接到它（不改子图层变换值，视觉与预合成一致；父合成尺寸不同时也正确）
            // · 效果/遮罩：可选「复制到子图层」（组效果变为逐层效果，图层相互叠加处与原来略有差异）
            // · 跳过并汇报：锁定图层、非预合成图层、开启时间重映射、时间伸缩≠100%、空预合成
            // · 一次只处理 1 个预合成图层：选中多个可解除的图层时直接提示并中止（批量解除容易出错）
            function bpc_doUnPreComp() {
                // 选项窗口为按需重建：先确保存在（读取 unGrp 前必须）
                ensureOptDlg();
                var comp = app.project.activeItem;
                if (!(comp instanceof CompItem)) { qc_alert(qcT("请先激活合成窗口")); return; }

                var selLayers = getSelLayers(comp);
                if (selLayers.length === 0) { qc_alert(qcT("请在时间轴选中要解除的预合成图层")); return; }

                var opts = {
                    bakeXform: unpc_drpText(myPal.grp.unGrp.unAttrGrp.unXformDrp) === "烘焙到图层",
                    keepXform: unpc_drpText(myPal.grp.unGrp.unAttrGrp.unXformDrp) === "控制空层",
                    copyAttrs: unpc_drpText(myPal.grp.unGrp.unAttrGrp.unAttrDrp) === "复制到子图层",
                    prepend: myPal.grp.unGrp.unNameGrp.unPrependChk.value,
                    usePrefix: myPal.grp.unGrp.unNameGrp.unPrefixChk.value,
                    prefix: myPal.grp.unGrp.unNameGrp.unPrefixTxt.text,
                    keepPreLayer: myPal.grp.unGrp.unOptGrp.unKeepChk.value,
                    delSource: myPal.grp.unGrp.unOptGrp.unDelChk.value
                };

                var targets = []; // 只记 名称+id：Layer 引用不能跨图层栈变动持有
                var st = unpc_newStats();
                for (var i = 0; i < selLayers.length; i++) {
                    var lyr = selLayers[i];
                    if (lyr.locked) { st.locked++; continue; }
                    if (!isPreCompLayer(lyr)) { st.notPre++; continue; }
                    var why = unpc_unsupported(lyr);
                    if (why !== null) { st.unsupported.push(lyr.name + qcT("（") + why + qcT("）")); continue; }
                    targets.push({ name: lyr.name, id: unpc_layerId(lyr) });
                }
                if (targets.length === 0) {
                    qc_alert(qcT("选中的图层中没有可解除的预合成图层。\n\n") + unpc_skipSummary(st));
                    return;
                }
                // 只允许「单个解除」：一次处理多个预合成图层很容易出错（连续改动图层栈使
                // 现场重取与摆放相互干扰），故直接禁止批量——提示保持一句话，不啰嗦。
                if (targets.length > 1) {
                    qc_alert(qcT("请选择单个合成"));
                    return;
                }

                tcd_savePrefs();
                app.beginUndoGroup(qcT("QuickComp - 解除预合成"));

                // 先清空选中：每个预合成解除后只选中它自己提取出的图层（见 unpc_dissolveLayer 第 7 步）
                try {
                    for (var ci = 1; ci <= comp.numLayers; ci++) {
                        try { comp.layer(ci).selected = false; } catch (e) { }
                    }
                } catch (e) { }

                // 已有图层名集合（排除待解除的预合成图层；勾选「保留预合成图层」时不排除）
                var nameMap = unpc_nameSet(comp, opts.keepPreLayer ? null : targets);
                var srcComps = [];
                try {
                    for (var t = 0; t < targets.length; t++) {
                        // 每解除一个预合成都会改动图层栈，下一个目标必须现场重取（见 unpc_dissolveLayer 注释）
                        var tgt = unpc_findLayer(comp, targets[t].name, targets[t].id);
                        if (tgt == null) {
                            st.failed++;
                            st.errors.push(qcT("找不到图层「") + targets[t].name + qcT("」"));
                            continue;
                        }
                        try {
                            unpc_dissolveLayer(comp, tgt, opts, st, srcComps, nameMap);
                        } catch (e) {
                            st.failed++;
                            st.errors.push(targets[t].name + qcT("：") + e.toString());
                        }
                    }

                    // 删除源合成：仅当不再被任何合成图层与渲染队列引用
                    if (opts.delSource) {
                        var gone = [];
                        for (var s = 0; s < srcComps.length; s++) {
                            var src = srcComps[s];
                            if (src == null) { continue; }
                            var sid = -1;
                            try { sid = src.id; } catch (e) { continue; } // 句柄已失效（前一轮已删）
                            var dup = false;
                            for (var r = 0; r < gone.length; r++) { if (gone[r] === sid) { dup = true; break; } }
                            if (dup) { continue; }
                            gone.push(sid);
                            try {
                                if (unpc_compInUse(src, comp)) { st.srcInUse++; continue; }
                                src.remove();
                                st.srcDeleted++;
                            } catch (e) { st.srcFail++; }
                        }
                    }

                } catch (e) {
                    // 兜底：任何未预料的异常都不让撤销组悬空
                    st.errors.push(qcT("中止：") + e.toString());
                }
                try { app.endUndoGroup(); } catch (e) { }
                // 无问题不弹窗（见 unpc_hasProblem / qc_report）
                qc_report(unpc_report(st), unpc_hasProblem(st));
            }

            // -------------------- 解除预合成：工具函数 --------------------
            function unpc_newStats() {
                return {
                    comps: 0, layers: 0, nulls: 0, baked: 0, bakeSkipped: 0, mattes: 0,
                    attrOk: 0, attrFail: 0, attrDropped: 0,
                    locked: 0, notPre: 0, unsupported: [], failed: 0, errors: [], warnings: [],
                    parentFail: 0, parentFallback: 0, orderFail: 0, srcDeleted: 0, srcInUse: 0, srcFail: 0,
                    internalLinks: 0, internalFallback: 0, copyFallback: 0, visRestored: 0
                };
            }

            // 警告去重（同一原因在多个子图层上重复出现时只报一次）
            function unpc_warn(st, msg) {
                for (var i = 0; i < st.warnings.length; i++) { if (st.warnings[i] === msg) { return; } }
                st.warnings.push(msg);
            }

            function unpc_drpText(drp) { return qc_drpKey(drp); }   // 规范值（中文）：与语言无关

            // 不可解除的原因（返回 null 表示可以处理）
            function unpc_unsupported(layer) {
                try { if (layer.timeRemapEnabled) return qcT("已开启时间重映射"); } catch (e) { }
                try {
                    var s = layer.stretch;
                    if (typeof s == "number" && !isNaN(s) && Math.abs(s - 100) > 1e-6) {
                        return qcT("时间伸缩 ") + s + "%";
                    }
                } catch (e) { }
                try { if (layer.source.numLayers === 0) return qcT("空预合成"); } catch (e) { }
                return null;
            }

            // 「源时间 0」在所属合成时间轴上的位置。
            // startTime 的读取值不可靠，故用 inPoint - sourceInPoint；
            // sourceInPoint 取不到时才回退 startTime。
            function unpc_startOffset(layer) {
                try {
                    var sin = layer.sourceInPoint;
                    if (typeof sin == "number" && !isNaN(sin)) return layer.inPoint - sin;
                } catch (e) { }
                try { return layer.startTime; } catch (e2) { return layer.inPoint; }
            }

            // 图层 id（AE 22.0+；老版本取不到就返回 null，改用名字定位）
            function unpc_layerId(layer) {
                try { var v = layer.id; return (typeof v == "number") ? v : null; } catch (e) { return null; }
            }

            // 在当前合成里现场定位图层：先按 id（精确、唯一），再按名字（老版本回退）。
            // 注意：AE 的 Layer 对象不适合跨图层栈变动长期持有，需要复用时一律用本函数重取。
            function unpc_findLayer(comp, name, id) {
                if (id != null) {
                    for (var i = 1; i <= comp.numLayers; i++) {
                        var l = null;
                        try { l = comp.layer(i); } catch (e) { l = null; }
                        if (l == null) { continue; }
                        try { if (l.id === id) { return l; } } catch (e) { }
                    }
                }
                if (name != null) {
                    for (var j = 1; j <= comp.numLayers; j++) {
                        var l2 = null;
                        try { l2 = comp.layer(j); } catch (e) { l2 = null; }
                        if (l2 == null) { continue; }
                        try { if (l2.name === name) { return l2; } } catch (e) { }
                    }
                }
                return null;
            }

            // 索引处那一层是否为目标图层（名字或 id 任一匹配即可）。
            // 仅用于**校验**（确认索引推算没错），不用于定位——名字/id 都可能不可靠。
            function unpc_isLayerAt(comp, idx, name, id) {
                var l = null;
                try { l = comp.layer(idx); } catch (e) { l = null; }
                if (l == null) { return false; }
                if (name != null) { try { if (l.name === name) { return true; } } catch (e) { } }
                if (id != null) { try { if (l.id === id) { return true; } } catch (e) { } }
                return false;
            }

            // 当前合成内已占用的图层名集合（小写为键），避免提取结果重名。
            // skipRecs：即将被解除的预合成图层（{name,id} 记录）——它们的名字不该占用
            // 提取图层的原名（否则「预合成 → 解除」往返会把 L1 变成 L1_1）。
            function unpc_nameSet(comp, skipRecs) {
                var skipNames = [];
                for (var s = 0; skipRecs != null && s < skipRecs.length; s++) { skipNames.push(skipRecs[s].name); }
                var map = {};
                for (var i = 1; i <= comp.numLayers; i++) {
                    var lyr = null;
                    try { lyr = comp.layer(i); } catch (e) { lyr = null; }
                    if (lyr == null) { continue; }
                    var isSkip = false;
                    for (var k = 0; k < skipNames.length; k++) { if (skipNames[k] === lyr.name) { isSkip = true; break; } }
                    if (isSkip) { continue; }
                    try { map[lyr.name.toLowerCase()] = true; } catch (e) { }
                }
                return map;
            }

            function unpc_takeName(map, base) {
                var nm = base;
                var k = 1;
                while (map[nm.toLowerCase()] === true) {
                    nm = base + "_" + k;
                    k++;
                }
                map[nm.toLowerCase()] = true;
                return nm;
            }

            function unpc_vecEqual(a, b) {
                if (!(a instanceof Array) || !(b instanceof Array)) return false;
                if (a.length !== b.length) return false;
                for (var i = 0; i < a.length; i++) {
                    if (Math.abs(a[i] - b[i]) > 1e-6) return false;
                }
                return true;
            }

            // 预合成图层的变换是否为「恒等映射」（源合成坐标 == 父合成坐标）：
            // 位置与锚点重合（c = P + (u - A) == u）、缩放 100、旋转 0、无动画/表达式、无父级。
            // 恒等时不需要控制空层；尺寸不同的预合成只要 位置==锚点 也仍是恒等映射。
            function unpc_isIdentityXform(layer) {
                try { if (layer.parent != null) return false; } catch (e) { return false; }
                var is3D = false;
                try { is3D = !!layer.threeDLayer; } catch (e) { }
                var names = ["ADBE Anchor Point", "ADBE Position", "ADBE Scale", "ADBE Rotate Z"];
                if (is3D) { names = names.concat(["ADBE Orientation", "ADBE Rotate X", "ADBE Rotate Y"]); }
                var tg = null;
                try { tg = layer.property("ADBE Transform Group"); } catch (e) { return false; }
                if (tg == null) { return false; }
                var props = [];
                for (var i = 0; i < names.length; i++) {
                    var p = null;
                    try { p = tg.property(names[i]); } catch (e) { p = null; }
                    if (p == null) { return false; }
                    try { if (p.isTimeVarying) return false; } catch (e) { return false; }
                    try { if (p.expressionEnabled) return false; } catch (e) { return false; }
                    props.push(p);
                }
                var ap = null, po = null, sc = null, rz = null;
                try { ap = props[0].value; po = props[1].value; sc = props[2].value; rz = props[3].value; } catch (e) { return false; }
                if (!unpc_vecEqual(ap, po)) return false;
                if (Math.abs(sc[0] - 100) > 1e-6 || Math.abs(sc[1] - 100) > 1e-6) return false;
                if (Math.abs(rz) > 1e-6) return false;
                if (is3D) {
                    try {
                        var or = props[4].value, rx = props[5].value, ry = props[6].value;
                        if (!unpc_vecEqual(or, [0, 0, 0])) return false;
                        if (Math.abs(rx) > 1e-6 || Math.abs(ry) > 1e-6) return false;
                    } catch (e) { return false; }
                }
                return true;
            }

            // 把源属性的值/关键帧/表达式搬到目标属性上（表达式优先，其次关键帧，最后静态值）
            function unpc_copyProp(src, dst) {
                try {
                    if (src.expressionEnabled && src.expression && src.expression.length > 0) {
                        dst.expression = src.expression;
                        return true;
                    }
                } catch (e) { }
                var nk = 0;
                try { nk = src.numKeys; } catch (e) { nk = 0; }
                if (nk > 0) {
                    var times = [], vals = [];
                    for (var i = 1; i <= nk; i++) {
                        try { times.push(src.keyTime(i)); vals.push(src.keyValue(i)); } catch (e) { }
                    }
                    if (times.length === nk && times.length > 0) {
                        try {
                            dst.setValuesAtTimes(times, vals);
                            for (var i = 1; i <= nk; i++) {
                                try { dst.setInterpolationTypeAtKey(i, src.keyInInterpolationType(i), src.keyOutInterpolationType(i)); } catch (e) { }
                                try { dst.setTemporalEaseAtKey(i, src.keyInTemporalEase(i), src.keyOutTemporalEase(i)); } catch (e) { }
                                try {
                                    if (src.isSpatial()) {
                                        dst.setSpatialTangentsAtKey(i, src.keyInSpatialTangent(i), src.keyOutSpatialTangent(i));
                                    }
                                } catch (e) { }
                                try { dst.setTemporalAutoBezierAtKey(i, src.keyTemporalAutoBezier(i)); } catch (e) { }
                                try { dst.setRovingAtKey(i, src.keyRoving(i)); } catch (e) { }
                            }
                            return true;
                        } catch (e) { }
                    }
                }
                try { dst.setValue(src.value); return true; } catch (e) { }
                return false;
            }

            // 预合成图层的变换 → 控制空层
            function unpc_copyTransform(srcLayer, dstLayer) {
                var names = ["ADBE Anchor Point", "ADBE Position", "ADBE Scale", "ADBE Rotate Z",
                             "ADBE Orientation", "ADBE Rotate X", "ADBE Rotate Y",
                             "ADBE Skew", "ADBE Skew Axis"];
                var stg = null, dtg = null;
                try { stg = srcLayer.property("ADBE Transform Group"); } catch (e) { return; }
                try { dtg = dstLayer.property("ADBE Transform Group"); } catch (e) { return; }
                for (var i = 0; i < names.length; i++) {
                    var sp = null, dp = null;
                    try { sp = stg.property(names[i]); } catch (e) { sp = null; }
                    try { dp = dtg.property(names[i]); } catch (e) { dp = null; }
                    if (sp == null || dp == null) { continue; }
                    unpc_copyProp(sp, dp);
                }
                try { dstLayer.autoOrient = srcLayer.autoOrient; } catch (e) { }
            }

            // 父子链接是否真的生效（Layer 对象每次取回都是新包装，用 id 比较）
            function unpc_isParentedTo(child, parent) {
                try {
                    var p = child.parent;
                    if (p == null) { return false; }
                    return (p.id === parent.id);
                } catch (e) { return false; }
            }

            // 变换属性快照（值 / 关键帧 / 表达式），供「无跳变设置父级」的回退方案使用
            function unpc_propState(p) {
                var s = { expr: null, hasKeys: false, value: null, keys: [] };
                try { if (p.expressionEnabled && p.expression) { s.expr = p.expression; return s; } } catch (e) { }
                var nk = 0;
                try { nk = p.numKeys; } catch (e) { nk = 0; }
                if (nk > 0) {
                    s.hasKeys = true;
                    for (var i = 1; i <= nk; i++) {
                        var k = { t: 0, v: null, inI: null, outI: null, inE: null, outE: null };
                        try { k.t = p.keyTime(i); k.v = p.keyValue(i); } catch (e) { continue; }
                        try { k.inI = p.keyInInterpolationType(i); k.outI = p.keyOutInterpolationType(i); } catch (e) { }
                        try { k.inE = p.keyInTemporalEase(i); k.outE = p.keyOutTemporalEase(i); } catch (e) { }
                        s.keys.push(k);
                    }
                } else {
                    try { s.value = p.value; } catch (e) { }
                }
                return s;
            }

            function unpc_propRestore(p, s) {
                if (s.expr != null) {
                    try { p.expression = s.expr; } catch (e) { }
                    return;
                }
                if (s.hasKeys && s.keys.length > 0) {
                    var times = [], vals = [];
                    for (var i = 0; i < s.keys.length; i++) { times.push(s.keys[i].t); vals.push(s.keys[i].v); }
                    try { p.setValuesAtTimes(times, vals); } catch (e) { }
                    for (var i = 0; i < s.keys.length; i++) {
                        var k = s.keys[i];
                        try { p.setInterpolationTypeAtKey(i + 1, k.inI, k.outI); } catch (e) { }
                        try { p.setTemporalEaseAtKey(i + 1, k.inE, k.outE); } catch (e) { }
                    }
                } else if (s.value != null) {
                    try { p.setValue(s.value); } catch (e) { }
                }
            }

            // 变换属性清单（含 3D / 斜切；取不到的自动跳过）
            function unpc_xformNames() {
                return ["ADBE Anchor Point", "ADBE Position", "ADBE Scale", "ADBE Rotate Z",
                        "ADBE Orientation", "ADBE Rotate X", "ADBE Rotate Y",
                        "ADBE Skew", "ADBE Skew Axis"];
            }

            function unpc_snapXform(layer) {
                var snaps = [];
                var tg = null;
                try { tg = layer.property("ADBE Transform Group"); } catch (e) { return snaps; }
                if (tg == null) { return snaps; }
                var names = unpc_xformNames();
                for (var i = 0; i < names.length; i++) {
                    var p = null;
                    try { p = tg.property(names[i]); } catch (e) { p = null; }
                    if (p == null) { continue; }
                    if (typeof p.numKeys == "number") {
                        snaps.push({ prop: p, state: unpc_propState(p) });
                        continue;
                    }
                    // 位置被「分离尺寸」成 X/Y(/Z) 时取到的是组：改快照各分量
                    try {
                        if (p.dimensionsSeparated) {
                            for (var d = 0; d < 3; d++) {
                                var f = null;
                                try { f = tg.property(names[i] + "_" + d); } catch (e) { f = null; }
                                if (f == null) { continue; }
                                if (typeof f.numKeys != "number") { continue; }
                                snaps.push({ prop: f, state: unpc_propState(f) });
                            }
                        }
                    } catch (e) { }
                }
                return snaps;
            }

            function unpc_restoreXform(layer, snaps) {
                for (var i = 0; i < snaps.length; i++) {
                    try { unpc_propRestore(snaps[i].prop, snaps[i].state); } catch (e) { }
                }
            }

            // 建立父子链接且不改子图层视觉（返回 "" 表示成功，否则返回失败原因）。
            // ① 首选原生 setParentWithJump；
            // ② 它不可用或没生效时，退回「快照变换值 → 设 parent → 还原变换值」——
            // AE 的 parent 赋值会反算子图层变换以避免跳变，把快照还原即等价于无跳变设父级。
            // unpc_usedFallback 记录最近一次调用是否走了回退方案（供结果提示统计）。
            var unpc_usedFallback = false;
            function unpc_parentWithJump(child, parent) {
                unpc_usedFallback = false;
                var firstErr = "";
                if (typeof child.setParentWithJump == "function") {
                    try {
                        child.setParentWithJump(parent);
                        if (unpc_isParentedTo(child, parent)) { return ""; }
                        firstErr = qcT("setParentWithJump 未生效");
                    } catch (e) {
                        firstErr = e.toString();
                    }
                } else {
                    firstErr = qcT("当前 AE 版本不支持 setParentWithJump");
                }
                var snaps = unpc_snapXform(child);
                if (snaps.length === 0) {
                    // 取不到变换属性就没法还原反算结果，宁可不设父级也不让图层跳位
                    return firstErr + qcT("；且无法读取变换属性，已放弃回退");
                }
                try {
                    child.parent = parent;
                    if (!unpc_isParentedTo(child, parent)) { return firstErr + qcT("；回退方式也未能设置父级"); }
                } catch (e2) {
                    return firstErr + qcT("；回退失败：") + e2.toString();
                }
                unpc_restoreXform(child, snaps);
                unpc_usedFallback = true;
                return "";
            }

            // -------------------- 解除预合成：变换烘焙（不新建图层） --------------------
            // 原理：外层（预合成图层）变换 o(u) = Pp + R(rz)·(Sp⊙(u − Ap))，
            // 子图层 c(q) = Pc + R(rc)·(Sc⊙(q − Ac))，合成后仍是「锚点+位置+缩放+旋转」形式：
            // 位置 P' = Pp + R(rz)·(Sp⊙(Pc − Ap))，缩放 S' = Sp⊙Sc，旋转 r' = rz + rc，锚点不变。
            // 该式在「外层缩放等比」或「子图层无旋转」时精确；两者都不满足时是剪切矩阵，
            // 无法用旋转×缩放表达 → 不做烘焙并提示改用「控制空层」。
            function unpc_bakePlan(layer) {
                var tg = null;
                try { tg = layer.property("ADBE Transform Group"); } catch (e) { tg = null; }
                if (tg == null) { return { ok: false, reason: qcT("读不到变换属性") }; }
                try { if (layer.threeDLayer) { return { ok: false, reason: qcT("预合成图层是 3D 图层") }; } } catch (e) { }
                try { if (layer.autoOrient != AutoOrientType.NO_AUTO_ORIENT) { return { ok: false, reason: qcT("预合成图层启用了自动定向") }; } } catch (e) { }
                try { if (layer.parent != null) { return { ok: false, reason: qcT("预合成图层带有父级") }; } } catch (e) { }
                var names = ["ADBE Anchor Point", "ADBE Position", "ADBE Scale", "ADBE Rotate Z",
                             "ADBE Skew", "ADBE Orientation", "ADBE Rotate X", "ADBE Rotate Y"];
                var props = [];
                for (var i = 0; i < names.length; i++) {
                    var p = null;
                    try { p = tg.property(names[i]); } catch (e) { p = null; }
                    props.push(p);
                }
                for (var i = 0; i < props.length; i++) {
                    if (props[i] == null) { continue; }
                    try { if (props[i].isTimeVarying) { return { ok: false, reason: qcT("预合成图层的变换带动画或表达式") }; } } catch (e) { }
                }
                var ap = null, pp = null, sp = null, rz = 0;
                try {
                    ap = props[0].value; pp = props[1].value; sp = props[2].value; rz = props[3].value;
                } catch (e) { return { ok: false, reason: qcT("读不到变换数值") }; }
                if (!(ap instanceof Array) || !(pp instanceof Array) || !(sp instanceof Array)) {
                    return { ok: false, reason: qcT("变换数值格式异常") };
                }
                var skew = (props[4] != null) ? props[4].value : 0;
                if (Math.abs(skew) > 1e-6) { return { ok: false, reason: qcT("预合成图层带斜切") }; }
                var ori = (props[5] != null) ? props[5].value : null;
                if (ori != null && (Math.abs(ori[0]) > 1e-6 || Math.abs(ori[1]) > 1e-6 || Math.abs(ori[2]) > 1e-6)) {
                    return { ok: false, reason: qcT("预合成图层带方向（Orientation）") };
                }
                var rx = (props[6] != null) ? props[6].value : 0;
                var ry = (props[7] != null) ? props[7].value : 0;
                if (Math.abs(rx) > 1e-6 || Math.abs(ry) > 1e-6) { return { ok: false, reason: qcT("预合成图层带 X/Y 轴旋转") }; }
                var uniform = Math.abs(sp[0] - sp[1]) < 1e-6;
                return { ok: true, ap: ap, pp: pp, sp: sp, rz: rz, uniform: uniform };
            }

            // 二维点按外层变换映射：u' = Pp + R(rz)·(Sp⊙(u − Ap))（第三维原样保留）
            function unpc_mapPoint(u, plan) {
                var dx = (u[0] - plan.ap[0]) * (plan.sp[0] / 100);
                var dy = (u[1] - plan.ap[1]) * (plan.sp[1] / 100);
                var rad = plan.rz * Math.PI / 180;
                var cos = Math.cos(rad), sin = Math.sin(rad);
                var out = [plan.pp[0] + dx * cos - dy * sin, plan.pp[1] + dx * sin + dy * cos];
                if (u.length > 2) { out.push(u[2]); }
                return out;
            }

            function unpc_bakePosProp(pos, plan) {
                var nk = 0;
                try { nk = pos.numKeys; } catch (e) { return false; }
                if (nk > 0) {
                    for (var i = 1; i <= nk; i++) {
                        var v = null;
                        try { v = pos.keyValue(i); } catch (e) { return false; }
                        try { pos.setValueAtKey(i, unpc_mapPoint(v, plan)); } catch (e) { return false; }
                    }
                    return true;
                }
                try { pos.setValue(unpc_mapPoint(pos.value, plan)); return true; } catch (e) { return false; }
            }

            function unpc_bakeScaleProp(sc, plan) {
                var kx = plan.sp[0] / 100, ky = plan.sp[1] / 100;
                var nk = 0;
                try { nk = sc.numKeys; } catch (e) { return false; }
                var apply = function (v) {
                    var out = [v[0] * kx, v[1] * ky];
                    if (v.length > 2) { out.push(v[2]); }
                    return out;
                };
                if (nk > 0) {
                    for (var i = 1; i <= nk; i++) {
                        try { sc.setValueAtKey(i, apply(sc.keyValue(i))); } catch (e) { return false; }
                    }
                    return true;
                }
                try { sc.setValue(apply(sc.value)); return true; } catch (e) { return false; }
            }

            function unpc_bakeRotProp(rot, plan) {
                var nk = 0;
                try { nk = rot.numKeys; } catch (e) { return false; }
                if (nk > 0) {
                    for (var i = 1; i <= nk; i++) {
                        try { rot.setValueAtKey(i, rot.keyValue(i) + plan.rz); } catch (e) { return false; }
                    }
                    return true;
                }
                try { rot.setValue(rot.value + plan.rz); return true; } catch (e) { return false; }
            }

            // 把外层变换烘焙进子图层（返回 "" 成功，否则原因）
            function unpc_bakeLayer(child, plan) {
                var tg = null;
                try { tg = child.property("ADBE Transform Group"); } catch (e) { tg = null; }
                if (tg == null) { return qcT("读不到子图层变换"); }
                try { if (child.threeDLayer) { return qcT("子图层是 3D 图层"); } } catch (e) { }
                var pos = null, sc = null, rot = null;
                try {
                    pos = tg.property("ADBE Position");
                    sc = tg.property("ADBE Scale");
                    rot = tg.property("ADBE Rotate Z");
                } catch (e) { return qcT("读不到子图层变换属性"); }
                if (pos == null || sc == null || rot == null) { return qcT("读不到子图层变换属性"); }
                try { if (pos.dimensionsSeparated) { return qcT("子图层位置已分离尺寸"); } } catch (e) { }
                var rotZero = true;
                try {
                    if (rot.isTimeVarying) { rotZero = false; }
                    else if (Math.abs(rot.value) > 1e-6) { rotZero = false; }
                } catch (e) { rotZero = false; }
                if (!plan.uniform && !rotZero) { return qcT("外层非等比缩放与子图层旋转叠加，无法精确烘焙"); }
                var ps = [pos, sc, rot];
                for (var i = 0; i < ps.length; i++) {
                    try { if (ps[i].expressionEnabled) { return qcT("子图层变换带表达式"); } } catch (e) { }
                }
                if (!unpc_bakePosProp(pos, plan)) { return qcT("位置换算失败"); }
                if (!unpc_bakeScaleProp(sc, plan)) { return qcT("缩放换算失败"); }
                if (!unpc_bakeRotProp(rot, plan)) { return qcT("旋转换算失败"); }
                return "";
            }

            // 把提取出的图层整组摆到预合成图层正上方（组内保持源合成自顶向下的顺序）。
            // ⚠ 全程只用**索引**定位图层：不比对名字、不比对 Layer.id。两者都可能不可靠——
            // 图层被移动后 Layer.id 的读取值可能与移动前记录值不一致；图层名的读取值也可能与脚本设置值
            // 不一致（AE 侧行为）。旧实现按身份查找 + 身份比对，一旦失配就会「一个图层都没搬动」
            // （整组留在合成顶部、顺序还是反的）或误报「未能按原顺序摆放」。
            // 前置条件（由 unpc_dissolveLayer 保证）：副本**自底向上**复制，复制完成后图层栈为
            // [ c0, c1, …, c(n-1), A1, …, Ak, P, … ]
            // c = 提取副本（顺序已与源合成一致）；A = 原本位于 P 之上的图层；P = 预合成图层。
            // 摆放只需把 A 图层自底向上依次 moveToBeginning——每次待搬的 A 图层恒在索引 n+k，
            // 搬 k 次后整组正好落到 P 正上方；P 本来就是最上层（k=0）时无需任何移动。
            // 回退策略：反复把「整组当前最上层」moveBefore(P)（P 的索引恒为 n+k+1：每次「自 P 上方移除 + 自 P 上方插入」）。
            // 返回 { gTop, ok }：gTop = 整组最上层现在的索引（1 基），ok = 是否已确认整组紧贴 P 之上。
            function unpc_placeGroup(comp, preRec, outRecs, k, st) {
                var n = (outRecs == null) ? 0 : outRecs.length;
                if (n <= 0) { return { gTop: -1, ok: true }; }
                if (k == null || k < 0) { k = 0; }
                var gTop = k + 1;

                // 整组是否已就位：P 在 gTop+n，且整组最下层（gTop+n-1）就是最后一个副本。
                // 名字或 id 任一匹配即可——只用于**校验**，不用于定位（两者都可能不可靠，故任一匹配都算通过）。
                function placedOk() {
                    var p = null;
                    try { p = comp.layer(gTop + n); } catch (e) { p = null; }
                    if (p == null) { return false; }
                    var isPre = false;
                    try { if (p.name === preRec.name) { isPre = true; } } catch (e) { }
                    if (!isPre) { try { if (preRec.id != null && p.id === preRec.id) { isPre = true; } } catch (e) { } }
                    if (!isPre) { return false; }
                    var last = outRecs[n - 1];
                    var l = null;
                    try { l = comp.layer(gTop + n - 1); } catch (e) { l = null; }
                    if (l == null) { return false; }
                    try { if (last.name != null && l.name === last.name) { return true; } } catch (e) { }
                    try { if (last.id != null && l.id === last.id) { return true; } } catch (e) { }
                    return false;
                }

                // 主策略：把 P 之上的图层自底向上搬到合成顶部（待搬者恒在索引 n+k）
                try {
                    for (var j = 0; j < k; j++) {
                        var a = comp.layer(n + k);
                        a.moveToBeginning();
                    }
                } catch (e) { }
                if (placedOk()) { return { gTop: gTop, ok: true }; }

                // 回退：反复把「整组当前最上层」（恒在索引 1）moveBefore(P)——
                // 每搬走一层，剩余组整体上移一层，P 的索引不变（n+k+1），最终组内顺序正确且紧贴 P 之上
                try {
                    for (var i = 0; i < n; i++) {
                        var l = comp.layer(1);
                        var p2 = comp.layer(n + k + 1);
                        l.moveBefore(p2);
                    }
                } catch (e2) { }
                if (placedOk()) { return { gTop: gTop, ok: true }; }

                // 两级都失败：如实报告（名字只用于提示文本，不参与定位）
                st.orderFail++;
                var dump = [];
                for (var d = 0; d < n; d++) {
                    var nm = "?";
                    try { nm = comp.layer(gTop + d).name; } catch (e3) { }
                    dump.push(qcT("第") + (gTop + d) + qcT("层「") + nm + qcT("」应为「") + outRecs[d].name + qcT("」"));
                }
                unpc_warn(st, qcT("提取图层未能按原顺序摆放（应插入到预合成图层的位置），请手动调整图层顺序（") + dump.join(qcT("，")) + qcT("）"));
                return { gTop: gTop, ok: false };
            }

            // 重建轨道遮罩（必须在整组摆放完成后调用）：
            // ① 源合成内部「A 被 B 遮罩」→ 副本 A 用副本 B 遮罩（按记录时 B 在源合成内的索引找对应副本）；
            // ② 预合成图层自身的遮罩 → 套到没有内部遮罩的提取图层（源图层自带遮罩的优先保留自己的；
            // 提取图层是源图层的单层近似，内部的遮罩关系比整体遮罩更精确）。
            // AE 23.0+ 用 setTrackMatte() 显式指定遮罩图层（遮罩不再依赖图层相邻位置，可逐层套用，结果精确）；
            // 旧版本退回位置语义（遮罩层正好在正上方）：内部遮罩按摆放后相邻关系恢复，
            // 预合成图层自身的遮罩只能套到整组最上层（正好位于遮罩层正下方），且控制空层挡在中间时无法套用。
            // 目标图层一律**按索引**取（gTop + 相对位置）：提取组已确认紧贴预合成图层之上，
            // 组内相对位置 == 源合成内的相对位置，因此不需要任何名字/id 查找。
            function unpc_rebuildMattes(comp, infos, outRecs, gTop, groupOk, preMatte, preIdx0, ctrlAbove, st) {
                var n = (outRecs == null) ? 0 : outRecs.length;
                if (n === 0 || gTop < 1) { return; }
                if (!groupOk) {
                    unpc_warn(st, qcT("提取图层未摆到预合成图层的位置，轨道遮罩未重建（请先修正图层顺序）"));
                    return;
                }
                var modern = false;
                var first = null;
                try { first = comp.layer(gTop); } catch (e) { first = null; }
                if (first != null) {
                    try { modern = (typeof first.setTrackMatte == "function"); } catch (e) { modern = false; }
                }
                var done = 0, fail = 0, failMsgs = [];
                for (var i = 0; i < infos.length; i++) {
                    var dst = null;
                    try { dst = comp.layer(gTop + i); } catch (e) { dst = null; }
                    if (dst == null) { continue; }
                    var matteLayer = null, type = null;
                    if (infos[i].matteIdx != null && infos[i].matteType != null) {
                        // ① 源合成内部遮罩：副本在整组内的相对位置与源合成一致
                        try { matteLayer = comp.layer(gTop + infos[i].matteIdx - 1); } catch (e) { matteLayer = null; }
                        type = infos[i].matteType;
                    } else if (preMatte != null && preMatte.has && preMatte.name != null) {
                        // ② 预合成图层自身的遮罩层：按索引推算新位置（P 之上的图层相对顺序不变、
                        // P 之下的图层整体下移 n 层），再按名字/id 校验，失配才全局查找
                        var pmL = null, pmIdx = -1;
                        if (preMatte.idx != null && preIdx0 != null) {
                            pmIdx = (preMatte.idx < preIdx0) ? preMatte.idx : (preMatte.idx + n);
                            try { pmL = comp.layer(pmIdx); } catch (e) { pmL = null; }
                        }
                        var okPm = false;
                        try { if (pmL != null && pmL.name === preMatte.name) { okPm = true; } } catch (e) { }
                        if (!okPm) { try { if (pmL != null && preMatte.id != null && pmL.id === preMatte.id) { okPm = true; } } catch (e) { } }
                        if (!okPm) { pmL = unpc_findLayer(comp, preMatte.name, preMatte.id); }
                        if (modern || (i === 0 && !ctrlAbove)) {
                            matteLayer = pmL;
                            type = preMatte.type;
                        }
                    }
                    if (matteLayer == null || type == null) { continue; }
                    // 遮罩层与目标图层在源合成里各自的显示开关（重建遮罩后要按原样还原，见下）
                    var wantMatteOn = null;
                    if (infos[i].matteIdx != null) {
                        var mIdx = infos[i].matteIdx - 1;
                        if (mIdx >= 0 && mIdx < infos.length && infos[mIdx] != null) { wantMatteOn = infos[mIdx].enabled; }
                    } else if (preMatte != null) {
                        wantMatteOn = preMatte.enabled;
                    }
                    try {
                        if (modern) {
                            dst.setTrackMatte(matteLayer, type);
                        } else {
                            dst.trackMatteType = type;
                        }
                        done++;
                        // AE 会把「成为遮罩层」的那一层的显示自动关掉 —— 用户的要求是
                        // 「该是显示就显示，该是隐藏就隐藏」，所以这里按源合成里的状态还原回去
                        if (pre_restoreEnabled(matteLayer, wantMatteOn)) { st.visRestored++; }
                        if (pre_restoreEnabled(dst, infos[i].enabled)) { st.visRestored++; }
                    } catch (e) { fail++; failMsgs.push(qcT("「") + (outRecs[i] != null ? outRecs[i].name : (qcT("第") + (gTop + i) + qcT("层"))) + qcT("」：") + e.toString()); }
                }
                // 提取出来的图层一律按源合成里的显示开关校一遍（不止上面碰过遮罩的那几个：
                // 复制 / 摆放 / 重建链接都可能让宿主动过这个开关）
                for (var v = 0; v < infos.length; v++) {
                    if (infos[v] == null) { continue; }
                    var vd = null;
                    try { vd = comp.layer(gTop + v); } catch (eV) { vd = null; }
                    if (pre_restoreEnabled(vd, infos[v].enabled)) { st.visRestored++; }
                }
                st.mattes += done;
                if (!modern && preMatte != null && preMatte.has && n > 1) {
                    unpc_warn(st, qcT("当前 AE 版本不支持 setTrackMatte：预合成图层自身的轨道遮罩只套到整组最上层，其余提取图层需手动确认"));
                }
                if (fail > 0) {
                    unpc_warn(st, qcT("有 ") + fail + qcT(" 个图层的轨道遮罩未能自动重建（") + failMsgs.join(qcT("；")) + qcT("），请手动确认"));
                }
            }

            // 效果与遮罩：整组逐项复制到目标图层（copy/paste 不可用时计为失败）
            function unpc_copyAttrs(srcLayer, dstLayer, st) {
                var groups = ["ADBE Effect Parade", "ADBE Mask Parade"];
                for (var gi = 0; gi < groups.length; gi++) {
                    var sg = null, dg = null;
                    try { sg = srcLayer.property(groups[gi]); } catch (e) { sg = null; }
                    try { dg = dstLayer.property(groups[gi]); } catch (e) { dg = null; }
                    if (sg == null || dg == null) { continue; }
                    var cnt = 0;
                    try { cnt = sg.numProperties; } catch (e) { cnt = 0; }
                    for (var i = 1; i <= cnt; i++) {
                        var sp = null;
                        try { sp = sg.property(i); } catch (e) { sp = null; }
                        if (sp == null) { continue; }
                        try {
                            dg.paste(sp.copy());
                            st.attrOk++;
                        } catch (e) { st.attrFail++; }
                    }
                }
                // 不透明度：预合成的组不透明度乘进每层（叠加处与原来略有差异）
                var so = null, dof = null;
                try {
                    so = srcLayer.property("ADBE Transform Group").property("ADBE Opacity");
                    dof = dstLayer.property("ADBE Transform Group").property("ADBE Opacity");
                } catch (e) { so = null; dof = null; }
                if (so != null && dof != null) {
                    var animated = false;
                    try { animated = so.isTimeVarying || so.expressionEnabled; } catch (e) { animated = false; }
                    var ov = 100;
                    try { ov = so.value; } catch (e) { ov = 100; }
                    if (animated) {
                        unpc_warn(st, qcT("预合成不透明度带动画/表达式，未合并到子图层"));
                    } else if (Math.abs(ov - 100) > 1e-6) {
                        try {
                            var nk = dof.numKeys;
                            if (nk > 0) {
                                for (var k = 1; k <= nk; k++) dof.setValueAtKey(k, dof.keyValue(k) * ov / 100);
                            } else {
                                dof.setValue(dof.value * ov / 100);
                            }
                            st.attrOk++;
                        } catch (e) { st.attrFail++; }
                    }
                }
                try {
                    // 仅在预合成图层改过混合模式时沿用（NORMAL 是默认值，不该覆盖子图层自己的模式）
                    if (srcLayer.blendingMode != BlendingMode.NORMAL) {
                        dstLayer.blendingMode = srcLayer.blendingMode;
                    }
                } catch (e) { }
            }

            // 预合成图层上会被丢弃的属性数（用于结果提示）
            function unpc_attrCount(layer) {
                var n = 0;
                var groups = ["ADBE Effect Parade", "ADBE Mask Parade"];
                for (var gi = 0; gi < groups.length; gi++) {
                    try {
                        var g = layer.property(groups[gi]);
                        if (g != null) n += g.numProperties;
                    } catch (e) { }
                }
                try {
                    var op = layer.property("ADBE Transform Group").property("ADBE Opacity");
                    if (op != null && Math.abs(op.value - 100) > 1e-6) n++;
                } catch (e) { }
                try {
                    if (layer.blendingMode != BlendingMode.NORMAL) n++;
                } catch (e) { }
                return n;
            }

            // 源合成是否仍被引用（任一合成图层以其为源 / 当前合成 / 渲染队列）
            function unpc_compInUse(item, activeComp) {
                try { if (activeComp != null && item.id === activeComp.id) return true; } catch (e) { }
                var n = app.project.numItems;
                for (var i = 1; i <= n; i++) {
                    var it = null;
                    try { it = app.project.item(i); } catch (e) { it = null; }
                    if (!(it instanceof CompItem)) { continue; }
                    for (var l = 1; l <= it.numLayers; l++) {
                        var src = null;
                        try { src = it.layer(l).source; } catch (e) { src = null; }
                        if (src != null && src.id === item.id) { return true; }
                    }
                }
                try {
                    var rq = app.project.renderQueue;
                    for (var r = 1; r <= rq.numItems; r++) {
                        var rc = null;
                        try { rc = rq.item(r).comp; } catch (e) { rc = null; }
                        if (rc != null && rc.id === item.id) { return true; }
                    }
                } catch (e) { }
                return false;
            }

            // 取图层的轨道遮罩图层对象（开函数时一次性记录，之后按名称/id 现场重取）：
            // AE 23.0+ 用 trackMatteLayer 取真实遮罩图层（挂空引用时不能猜相邻位置，按无遮罩处理）；
            // 旧版本没有该属性：遮罩层位于本图层正上方（经典布局）。
            function unpc_matteRef(layer, hostComp) {
                var modern = false;
                try { modern = (typeof layer.setTrackMatte == "function"); } catch (e) { modern = false; }
                var mt = null;
                try { mt = layer.trackMatteLayer; } catch (e) { mt = null; }
                if (mt != null) { return mt; }
                if (modern) { return null; }
                try {
                    if (layer.index >= 2) { return hostComp.layer(layer.index - 1); }
                } catch (e) { }
                return null;
            }

            // 单个预合成图层 → 提取子图层到当前合成
            // ⚠ AE 的 Layer 对象不能跨「图层栈变动」长期持有：每次 copyToComp / 增删图层 / 移动图层
            // 之后，先前取到的引用可能解析到别的图层（症状：只有第一个图层挂上空层，
            // 或报「图层的父级无法是它本身或其子级」——存的 ctrl 引用被解析成了副本自身）。
            // 因此本函数只在「取到引用的当下」使用它，需要复用的一律记下 **名称 / id**，
            // 用 unpc_findLayer 现场重新取（源合成不改动，其图层引用可安全持有）。
            function unpc_dissolveLayer(comp, preLayer, opts, st, srcList, nameMap) {
                // ---- 一次性读出预合成图层的信息 ----
                var srcComp = preLayer.source;
                var n = srcComp.numLayers;
                var preName = preLayer.name;
                var preId = unpc_layerId(preLayer);
                var preOffset = unpc_startOffset(preLayer);
                var preIn = preLayer.inPoint, preOut = preLayer.outPoint;
                var preLabel = 0, pre3D = false, preCollapse = false;
                try { preLabel = preLayer.label; } catch (e) { }
                try { pre3D = !!preLayer.threeDLayer; } catch (e) { }
                try { preCollapse = !!preLayer.collapseTransformation; } catch (e) { }
                var preParentName = null, preParentId = null;
                try {
                    var preParent = preLayer.parent;
                    if (preParent != null) { preParentName = preParent.name; preParentId = unpc_layerId(preParent); }
                } catch (e) { }

                // 预合成图层自身的轨道遮罩（若有）：预合成图层移除后，遮罩要套到提取图层上才能保持画面。
                // 顺带记下遮罩层当时的显示开关 —— AE 会在图层成为遮罩层时自动把它关掉，之后要按原样还原。
                var preMatte = { has: false, name: null, id: null, type: null, idx: null, enabled: null };
                try {
                    if (preLayer.hasTrackMatte) {
                        var pm = unpc_matteRef(preLayer, comp);
                        if (pm != null) {
                            preMatte.has = true;
                            preMatte.name = pm.name;
                            preMatte.id = unpc_layerId(pm);
                            preMatte.enabled = pre_snapEnabled(pm);
                            try { preMatte.idx = pm.index; } catch (e) { }
                            try { preMatte.type = preLayer.trackMatteType; } catch (e) { }
                        }
                    }
                } catch (e) { }

                // 现场取当前的预合成图层（用于摆放 / 取属性 / 删除）
                function preNow() { return unpc_findLayer(comp, preName, preId); }

                // 预合成图层的位置与「其上图层」的数量 k：k 是摆放算法唯一需要的几何信息
                var preIdx0 = 0;
                try { preIdx0 = preLayer.index; } catch (e) { preIdx0 = 0; }
                var aboveCount = (preIdx0 > 1) ? (preIdx0 - 1) : 0;

                // 源合成子图层信息（自顶向下：layer(1) 为最上层）
                // 顺带记录每个子图层的轨道遮罩：遮罩层在源合成内的 1 基索引 matteIdx + 遮罩类型 matteType。
                // （copyToComp 不会把遮罩关系正确带过来——AE 23.0+ 的副本要么悬空指向源合成图层，
                // 要么丢类型；旧版本的副本类型虽保留，但与遮罩图层的相邻关系在重排后不再保证。）
                var infos = [];
                for (var i = 1; i <= n; i++) {
                    var ch = srcComp.layer(i);
                    var pinfo = { layer: ch, offset: unpc_startOffset(ch), name: ch.name, matteIdx: null, matteType: null,
                                  parentIdx: null, parentName: null, parentId: null, copyMode: "",
                                  enabled: pre_snapEnabled(ch) };
                    try {
                        if (ch.hasTrackMatte) {
                            pinfo.matteType = ch.trackMatteType;
                            var mt = unpc_matteRef(ch, srcComp);
                            if (mt != null) { pinfo.matteIdx = mt.index; }
                        }
                    } catch (e) { }
                    // 源合成内部的父子链接：记下父级在源合成里的 1 基索引 + 名字 / id，
                    // 提取完在父合成里按「子副本 ← 父副本」重建。父级只可能在同一合成里，
                    // 所以带父级的图层，它的父级必然也在这次提取的集合里。
                    try {
                        var par0 = ch.parent;
                        if (par0 != null) {
                            pinfo.parentIdx = par0.index;
                            pinfo.parentName = par0.name;
                            pinfo.parentId = unpc_layerId(par0);
                        }
                    } catch (eP) { }
                    infos.push(pinfo);
                }

                // 1) 变换：烘焙到图层（默认，不建空层）/ 控制空层 / 丢弃
                // 控制空层在**摆放完成后**才创建（见 2c）——提前创建会打乱下面全索引法的索引推算
                var ctrlName = "";
                var bakePlan = null;
                var identity = true;
                try { identity = unpc_isIdentityXform(preLayer); } catch (e) { identity = false; }
                if (!identity) {
                    if (opts.keepXform) {
                        try { ctrlName = unpc_takeName(nameMap, preName + qcT("_变换")); } catch (e) { ctrlName = ""; }
                        st.nulls++;
                    } else if (opts.bakeXform) {
                        bakePlan = unpc_bakePlan(preLayer);
                        if (!bakePlan.ok) {
                            st.bakeSkipped++;
                            unpc_warn(st, qcT("「") + preName + qcT("」的变换无法烘焙（") + bakePlan.reason + qcT("），提取图层保持原变换；需要保留可改用「控制空层」"));
                        }
                    } else {
                        st.warnings.push(qcT("「") + preName + qcT("」的变换已丢弃（变换方式选「丢弃」）"));
                    }
                }

                // 2) 自底向上复制 + 设时间 + 命名 + 烘焙
                // 副本恒落在 comp.layer(1)：自底向上复制完成后，整组已在合成顶部**且顺序与源合成一致**
                // （旧实现自顶向下复制，整组在顶部是反序，只能靠后续移动纠正——移动一旦失效就会「最下层跑到最上层」）
                var outRecs = [];
                var copiedN = 0; // 已复制成功的副本数（失败时要撤掉，别留半截）
                try {
                for (var i = infos.length - 1; i >= 0; i--) {
                    var info = infos[i];
                    // 复制走 pre_copyIntoComp：AE 在撤销组打开时会拒绝复制带父级 / 链接表达式的图层
                    // （源合成内部有父子链接时必然踩到），它自带「摘父级 / 关撤销组」回退
                    var cpres = pre_copyIntoComp(comp, info.layer, qcT("QuickComp - 解除预合成"));
                    if (!cpres.ok) { throw new Error(cpres.err); }
                    info.copyMode = cpres.mode;
                    if (cpres.mode !== "") { st.copyFallback++; }
                    var nl = comp.layer(1); // 副本落在 comp.layer(1)
                    copiedN++;
                    st.layers++;
                    try { nl.startTime = preOffset + info.offset; } catch (e) { }
                    try { if (nl.inPoint < preIn - 1e-6) nl.inPoint = preIn; } catch (e) { }
                    try { if (nl.outPoint > preOut + 1e-6) nl.outPoint = preOut; } catch (e) { }
                    var base = info.name;
                    if (opts.prepend) base = preName + "_" + base;
                    if (opts.usePrefix && opts.prefix.replace(/\s/g, "") !== "") base = opts.prefix + base;
                    var finalName = base;
                    try { finalName = unpc_takeName(nameMap, base); nl.name = finalName; } catch (e) { }
                    // 烘焙只做「链接根图层」：内部子图层的变换是相对父级的，父级已经承担了外层变换，
                    // 再给子层烘一遍就等于叠两次
                    if (bakePlan != null && bakePlan.ok && info.parentIdx == null) {
                        var berr = unpc_bakeLayer(nl, bakePlan);
                        if (berr !== "") {
                            st.bakeSkipped++;
                            unpc_warn(st, qcT("「") + finalName + qcT("」变换未烘焙：") + berr);
                        } else {
                            st.baked++;
                        }
                    }
                    outRecs[i] = { name: finalName, id: unpc_layerId(nl) };
                }
                } catch (eCopy) {
                    // 复制失败：把这次已经复制进来的副本撤掉，别在父合成里留半截提取结果
                    for (var q = 0; q < copiedN; q++) {
                        try { comp.layer(1).remove(); } catch (eRm) { break; }
                    }
                    throw eCopy;
                }

                // 2b) 摆放：整组紧贴预合成图层之上，组内保持源合成自顶向下的顺序（全索引法，见 unpc_placeGroup）
                var placeRes = unpc_placeGroup(comp, { name: preName, id: preId }, outRecs, aboveCount, st);
                var gTop = placeRes.gTop;

                // 2b-2) 源合成内部的父子链接重建：副本按「子 ← 父」重新挂回去，
                // 整组在父合成里的相对层级才与原合成一致（否则子图层会散到自己的本地位置上）。
                // 一律用「不改变换值」的 setParentWithJump —— 前提是副本手里拿的是「相对父级」的
                // 本地变换值；走了「摘父级」回退的副本值已是世界值，先搬回本地值再挂（
                // 不搬回的话，子层不会跟着链接根一起承担外层变换 —— 预合成与父合成尺寸不同时，
                // 表现就是「解除后位置变了」）。都按 id/名字现场重取图层。
                var locParent = 0, locParentOk = 0;
                for (var i = 0; i < infos.length; i++) {
                    if (infos[i].parentIdx == null) { continue; }
                    locParent++;
                    var cnRec = outRecs[i], pnRec = outRecs[infos[i].parentIdx - 1];
                    if (cnRec == null || pnRec == null) {
                        st.parentFail++;
                        unpc_warn(st, qcT("内部父子链接失败：找不到副本（子「") + infos[i].name + qcT("」）"));
                        continue;
                    }
                    var clRef = unpc_findLayer(comp, cnRec.name, cnRec.id);
                    var plRef = unpc_findLayer(comp, pnRec.name, pnRec.id);
                    if (clRef == null || plRef == null) {
                        st.parentFail++;
                        unpc_warn(st, qcT("内部父子链接失败：找不到图层（子「") + cnRec.name + qcT("」← 父「") + pnRec.name + qcT("」）"));
                        continue;
                    }
                    // 回退复制出来的副本：先把「相对父级」的本地变换值搬回来
                    pre_restoreLocalXform(infos[i].layer, clRef, infos[i].copyMode);
                    var ierr = unpc_parentWithJump(clRef, plRef);
                    if (ierr === "" && unpc_usedFallback) { st.internalFallback++; }
                    if (ierr !== "") {
                        st.parentFail++;
                        unpc_warn(st, qcT("内部父子链接失败：") + ierr + qcT("（子「") + cnRec.name + qcT("」← 父「") + pnRec.name + qcT("」）"));
                    } else {
                        st.internalLinks++;
                        locParentOk++;
                    }
                }

                // 2c) 控制空层：摆放完成后创建，再挪到整组正上方
                var nullIdx = -1;
                if (ctrlName !== "" && placeRes.ok) {
                    try {
                        var ctrlNew = comp.layers.addNull(comp.duration);
                        try { ctrlNew.name = ctrlName; } catch (e) { }
                        try { ctrlNew.label = preLabel; } catch (e) { }
                        try { ctrlNew.threeDLayer = pre3D; } catch (e) { } // 3D 预合成的变换在 3D 空间生效
                        var preForXform = preNow();
                        if (preForXform == null) { try { preForXform = comp.layer(gTop + outRecs.length); } catch (e) { } }
                        if (preForXform != null) { unpc_copyTransform(preForXform, ctrlNew); }
                        try { ctrlNew.startTime = preOffset; if (ctrlNew.inPoint < preIn - 1e-6) ctrlNew.inPoint = preIn; } catch (e) { }
                        try { if (ctrlNew.outPoint > preOut + 1e-6) ctrlNew.outPoint = preOut; } catch (e) { }
                        // addNull 前置 → 整组下移 1 层；再把它挪到整组正上方（空层本来就在整组上方，净位移 0）
                        gTop = gTop + 1;
                        var ctrlId = unpc_layerId(ctrlNew);
                        try { ctrlNew.moveBefore(comp.layer(gTop)); } catch (e) { }
                        if (unpc_isLayerAt(comp, gTop - 1, ctrlName, ctrlId)) {
                            nullIdx = gTop - 1; // 空层已紧贴整组之上（整组索引不变）
                        } else if (unpc_isLayerAt(comp, 1, ctrlName, ctrlId)) {
                            nullIdx = 1; // 没能挪动：留在合成顶部（父子链接仍可建立）
                            unpc_warn(st, qcT("控制空层未能移到提取组正上方（已保留在合成顶部），请手动调整"));
                        } else {
                            nullIdx = -1;
                            unpc_warn(st, qcT("找不到刚创建的控制空层，父子链接已跳过"));
                        }
                        // 预合成图层自己挂在别的图层下时，控制空层继承同一父级（保持整体变换）
                        if (nullIdx > 0 && (preParentName != null || preParentId != null)) {
                            var parRef = unpc_findLayer(comp, preParentName, preParentId);
                            var ctrlRef = null;
                            try { ctrlRef = comp.layer(nullIdx); } catch (e) { ctrlRef = null; }
                            if (parRef != null && ctrlRef != null) {
                                var cerr = unpc_parentWithJump(ctrlRef, parRef);
                                if (cerr !== "") { unpc_warn(st, qcT("控制空层的父级链接失败：") + cerr); }
                            }
                        }
                    } catch (e) {
                        nullIdx = -1;
                        unpc_warn(st, qcT("控制空层创建失败：") + e.toString());
                    }
                }

                // 3) 父子链接（索引法）：只有**链接根图层**（源合成里没有父级的那些）挂到控制空层；
                // 内部子图层保留 2b-2) 建好的内部链接（一个图层只能有一个父级）
                if (nullIdx > 0) {
                    var par = null;
                    try { par = comp.layer(nullIdx); } catch (e) { par = null; }
                    for (var i = 0; i < outRecs.length; i++) {
                        if (infos[i] != null && infos[i].parentIdx != null) { continue; } // 内部子图层跳过
                        var child = null;
                        try { child = comp.layer(gTop + i); } catch (e) { child = null; }
                        if (child == null || par == null) {
                            st.parentFail++;
                            unpc_warn(st, qcT("父子链接失败：找不到图层（子「") + outRecs[i].name + qcT("」/ 父「") + ctrlName + qcT("」）"));
                            continue;
                        }
                        var perr = unpc_parentWithJump(child, par);
                        if (perr !== "") {
                            st.parentFail++;
                            var gotParent = "?";
                            try {
                                var gp = child.parent;
                                gotParent = (gp == null) ? qcT("无") : (gp.name + " #" + gp.id + qcT(" 第") + gp.index + qcT("层"));
                            } catch (e) { }
                            unpc_warn(st, qcT("父子链接失败：") + perr + qcT("（子「") + outRecs[i].name + qcT("」← 父「") + ctrlName + qcT("」；实际父级=") + gotParent + qcT("）"));
                        } else if (unpc_usedFallback) {
                            st.parentFallback++;
                        }
                    }
                }

                // 3b) 轨道遮罩：源合成内部关系在副本之间重建；预合成图层自身的遮罩套到没有内部遮罩的提取图层
                // （必须在摆放完成后：AE 23.0+ 的 setTrackMatte 不依赖位置，但旧版本依赖「遮罩层在正上方」）
                unpc_rebuildMattes(comp, infos, outRecs, gTop, placeRes.ok, preMatte, preIdx0,
                    (nullIdx > 0 && nullIdx === gTop - 1), st);

                // 4) 效果 / 遮罩 / 不透明度 / 混合模式（按索引取目标图层）
                var preForAttrs = preNow();
                if (preForAttrs != null) {
                    if (opts.copyAttrs) {
                        if (placeRes.ok) {
                            for (var i = 0; i < outRecs.length; i++) {
                                var dst = null;
                                try { dst = comp.layer(gTop + i); } catch (e) { dst = null; }
                                if (dst != null) { unpc_copyAttrs(preForAttrs, dst, st); }
                            }
                        }
                    } else {
                        var dropped = 0;
                        try { dropped = unpc_attrCount(preForAttrs); } catch (e) { dropped = 0; }
                        st.attrDropped += dropped;
                    }
                }

                // 5) 源合成内的特殊图层：提示用户复核
                var cams = 0, lights = 0, mattes = 0, parented = 0;
                for (var i = 1; i <= n; i++) {
                    var L = null;
                    try { L = srcComp.layer(i); } catch (e) { L = null; }
                    if (L == null) { continue; }
                    try { if (L instanceof CameraLayer) cams++; } catch (e) { }
                    try { if (L instanceof LightLayer) lights++; } catch (e) { }
                    try { if (L.hasTrackMatte || L.isTrackMatte) mattes++; } catch (e) { }
                    try { if (L.parent != null) parented++; } catch (e) { }
                }
                if (cams > 0 || lights > 0) {
                    st.warnings.push(qcT("「") + preName + qcT("」内含相机/灯光 ") + (cams + lights) + qcT(" 个，提取后与父合成相机可能冲突，请检查"));
                }
                if (mattes > 0 && st.mattes === 0) {
                    st.warnings.push(qcT("「") + preName + qcT("」内有轨道遮罩 ") + mattes + qcT(" 处，未能自动重建，请确认遮罩指向"));
                }
                if (parented > 0 && locParentOk < parented) {
                    st.warnings.push(qcT("「") + preName + qcT("」内有父子链接 ") + parented + qcT(" 处，已重建 ") + locParentOk +
                        qcT(" 处，其余未能建立（见下方注意），请确认父级指向"));
                }
                if (preCollapse) {
                    st.warnings.push(qcT("「") + preName + qcT("」开启了连续栅格化，提取后矢量缩放行为可能变化"));
                }

                // 6) 移除预合成图层（现场重取后再删，避免删错图层）
                if (!opts.keepPreLayer) {
                    var preDel = preNow();
                    if (preDel == null) {
                        st.errors.push(qcT("找不到要移除的预合成图层「") + preName + qcT("」"));
                    } else {
                        try { preDel.remove(); } catch (e) { st.errors.push(qcT("移除「") + preName + qcT("」失败：") + e.toString()); }
                    }
                }

                // 7) 选中提取出的图层（按索引，逐个容错；此时预合成图层已移除，组仍在 [gTop .. gTop+n-1]）
                if (placeRes.ok) {
                    for (var i = 0; i < outRecs.length; i++) {
                        var sl = null;
                        try { sl = comp.layer(gTop + i); } catch (e) { sl = null; }
                        if (sl != null) { try { sl.selected = true; } catch (e) { } }
                    }
                }

                st.comps++;
                srcList.push(srcComp);
            }

            function unpc_skipSummary(st) {
                var s = [];
                if (st.locked > 0) s.push(qcT("跳过锁定图层 ") + st.locked + qcT(" 个"));
                if (st.notPre > 0) s.push(qcT("跳过非预合成图层 ") + st.notPre + qcT(" 个"));
                if (st.unsupported.length > 0) s.push(qcT("跳过不支持 ") + st.unsupported.length + qcT(" 个：\n ") + st.unsupported.join("\n "));
                if (st.failed > 0) s.push(qcT("失败 ") + st.failed + qcT(" 个"));
                return s.join("\n");
            }

            function unpc_report(st) {
                var lines = [];
                lines.push(qcT("完成：解除 ") + st.comps + qcT(" 个预合成，提取 ") + st.layers + qcT(" 个图层"));
                if (st.nulls > 0) lines.push(qcT("新建变换控制空层 ") + st.nulls + qcT(" 个"));
                if (st.baked > 0) lines.push(qcT("变换已烘焙进 ") + st.baked + qcT(" 个图层（未新建空层）"));
                if (st.bakeSkipped > 0) lines.push(qcT("变换未烘焙 ") + st.bakeSkipped + qcT(" 个（见下方注意）"));
                if (st.mattes > 0) lines.push(qcT("重建轨道遮罩 ") + st.mattes + qcT(" 处"));
                if (st.attrOk > 0) {
                    lines.push(qcT("复制效果/遮罩 ") + st.attrOk + qcT(" 项") + (st.attrFail > 0 ? qcT("（失败 ") + st.attrFail + qcT(" 项）") : ""));
                } else if (st.attrFail > 0) {
                    lines.push(qcT("效果/遮罩复制失败 ") + st.attrFail + qcT(" 项"));
                }
                if (st.srcDeleted > 0) lines.push(qcT("删除源合成 ") + st.srcDeleted + qcT(" 个"));
                if (st.srcInUse > 0) lines.push(qcT("源合成仍被引用，未删除 ") + st.srcInUse + qcT(" 个"));
                if (st.srcFail > 0) lines.push(qcT("源合成删除失败 ") + st.srcFail + qcT(" 个"));
                if (st.orderFail > 0) lines.push(qcT("有 ") + st.orderFail + qcT(" 个预合成的提取图层顺序未能自动摆好（见下方注意）"));
                if (st.internalLinks > 0) {
                    lines.push(qcT("重建源合成内的父子链接 ") + st.internalLinks + qcT(" 处") +
                        (st.internalFallback > 0 ? qcT("（其中 ") + st.internalFallback + qcT(" 处走了回退方案）") : ""));
                }
                if (st.copyFallback > 0) {
                    lines.push(qcT("有 ") + st.copyFallback + qcT(" 个图层走了回退复制（AE 拒绝在撤销组里复制带父级 / 链接表达式的图层）"));
                }
                if (st.parentFail > 0) {
                    lines.push(qcT("父子链接未建立 ") + st.parentFail + qcT(" 个（见下方注意/错误）"));
                } else if (st.parentFallback > 0) {
                    lines.push(qcT("父子链接 ") + st.parentFallback + qcT(" 个走了回退方案（setParentWithJump 未生效，已用变换还原等效实现）"));
                }
                var skip = unpc_skipSummary(st);
                if (skip !== "") lines.push("", skip);
                if (st.attrDropped > 0) {
                    lines.push(qcT("提示：丢弃预合成图层的属性 ") + st.attrDropped + qcT(" 项（可在选项中改为「复制到子图层」）"));
                }
                if (st.warnings.length > 0) {
                    lines.push("", qcT("注意："), st.warnings.slice(0, 8).join("\n") + (st.warnings.length > 8 ? "\n…" : ""));
                }
                if (st.errors.length > 0) {
                    lines.push("", qcT("错误："), st.errors.slice(0, 8).join("\n") + (st.errors.length > 8 ? "\n…" : ""));
                }
                return lines.join("\n");
            }

            // 是否存在「不符合预期」的问题（决定是否弹窗）。算问题：
            // · 失败/错误/警告
            // · 效果·遮罩复制失败、父级链接失败、顺序未摆好、源合成删除失败
            // · 因不支持而被跳过的图层（时间重映射、时间伸缩≠100%、空预合成）——解除没完成
            // 不算问题：跳过锁定图层 / 非预合成图层（预期内的筛选），按选项丢弃属性、统计类信息。
            function unpc_hasProblem(st) {
                return st.failed > 0 || st.errors.length > 0 || st.warnings.length > 0 ||
                    st.attrFail > 0 || st.parentFail > 0 || st.orderFail > 0 || st.srcFail > 0 ||
                    st.unsupported.length > 0;
            }

            // -------------------- 主功能：完整复制合成 --------------------
            function bpc_doDuplicate() {
                // 选项窗口为按需重建：先确保存在（读取 dupGrp 前必须）
                ensureOptDlg();
                tcd_expFixCount = 0;

                // ---- 输入校验 ----
                var errors = [];

                if (myPal.grp.dupGrp.advGrp.preSufGrp.preSufChk.value) {
                    if (myPal.grp.dupGrp.advGrp.preSufGrp.preSufTxt.text === "") {
                        errors.push(qcTf("未填写{0}内容", [qc_drpKey(myPal.grp.dupGrp.advGrp.preSufGrp.preSufDrp)]));
                    }
                }
                if (myPal.grp.dupGrp.advGrp.replGrp.replChk.value) {
                    if (myPal.grp.dupGrp.advGrp.replGrp.replSrchTxt.text === "" ||
                        myPal.grp.dupGrp.advGrp.replGrp.replReplTxt.text === "") {
                        errors.push(qcT("未填写查找和替换内容"));
                    }
                }
                if (myPal.grp.dupGrp.advGrp.incExcGrp.incExcChk.value) {
                    if (myPal.grp.dupGrp.advGrp.incExcGrp.incExcTxt.text === "") {
                        errors.push(qcTf("未填写排除内容：{0}", [qc_drpKey(myPal.grp.dupGrp.advGrp.incExcGrp.incExcDrp)]));
                    }
                    if (qc_drpKey(myPal.grp.dupGrp.advGrp.incExcGrp.incExcDrp) === "正则匹配") {
                        try {
                            var re = new RegExp(myPal.grp.dupGrp.advGrp.incExcGrp.incExcTxt.text, "g");
                        } catch (e) {
                            errors.push(qcT("排除正则无效：") + myPal.grp.dupGrp.advGrp.incExcGrp.incExcTxt.text);
                        }
                    }
                }
                if (myPal.grp.dupGrp.grpFldGrp.grpFldChk.value) {
                    if (myPal.grp.dupGrp.grpFldGrp.grpFldTxt.text === "") {
                        errors.push(qcT("未填写分组文件夹名称"));
                    }
                }

                // 目标合成来源（按优先级）：
                // 1) 当前合成时间轴中选中的「合成图层」→ 取其源合成（可在合成内直接选嵌套合成来复制）
                // 2) 项目面板中选中的合成
                // 时间轴优先：双击打开合成时项目面板往往仍选中着父合成，若以项目面板优先会复制错对象。
                var selItems = [];
                var selFrom = "";
                var tlRecords = []; // 时间轴选中的合成图层记录（复制后用于自动加入该合成）
                var activeComp = app.project.activeItem;
                if (activeComp instanceof CompItem) {
                    var tlLayers = activeComp.selectedLayers;
                    for (var li = 0; li < tlLayers.length; li++) {
                        var lyrSrc = null;
                        try { lyrSrc = tlLayers[li].source; } catch (eLyr) { lyrSrc = null; }
                        if (lyrSrc instanceof CompItem) {
                            tlRecords.push({ layer: tlLayers[li], source: lyrSrc });
                            // 同一子合成被多个图层使用时只收一次
                            var seen = false;
                            for (var sj = 0; sj < selItems.length; sj++) {
                                if (selItems[sj].id === lyrSrc.id) { seen = true; break; }
                            }
                            if (!seen) selItems.push(lyrSrc);
                        }
                    }
                    if (selItems.length > 0) selFrom = qcT("时间轴选中的合成图层");
                }
                if (selItems.length === 0) {
                    selItems = app.project.selection.slice(0);
                    if (selItems.length > 0) selFrom = qcT("项目面板选中项");
                    for (var i = 0; i < selItems.length; i++) {
                        if (!(selItems[i] instanceof CompItem)) {
                            errors.push(qcT("选中项包含非合成项，请只选择要复制的顶层合成。"));
                            break;
                        }
                    }
                }
                if (selItems.length <= 0) {
                    errors.push(qcT("未找到要复制的合成。\n可在时间轴选中合成图层（嵌套合成），或在项目面板选中合成。"));
                }

                tcd_savePrefs();

                tcd_fixExp = myPal.grp.dupGrp.advGrp.advChkRow.expChk.value;

                if (myPal.grp.dupGrp.advGrp.depGrp.depChk.value) {
                    tcd_maxDepth = myPal.grp.dupGrp.advGrp.depGrp.depTxt.text;
                } else {
                    tcd_maxDepth = -1;
                }

                // 「份数」就在「复制合成」面板的常显区（不在「高级选项」折叠里）。
                // 控件名仍是 copyTxt，app.settings 的键不变。
                var copies = parseInt(myPal.grp.dupGrp.commonGrp.copyTxt.text);
                if (!isFinite(copies) || copies < 1) {
                    errors.push(qcT("份数无效，必须是不小于 1 的整数。"));
                }

                var expErrors = [];
                if (errors.length > 0) {
                    qc_alert(qcT("错误\n") + errors.join("\n"));
                    return;
                }

                app.beginUndoGroup(qcT("QuickComp - 完整复制"));
                app.beginSuppressDialogs();

                var max = app.project.numItems * copies;
                if (tcd_fixExp) { max = max * 2; }
                // 上一轮可能留下的进度窗（脚本被 Esc 中止 / 收尾没走到）先收掉；
                // 建不起来（宿主 ScriptUI 异常）也让 tcd_progDlg 保持 null —— 所有进度更新都走
                // qc_progUpdate / qc_progSetTitle 这些 null 安全的入口，不会把「没有进度窗」
                // 升级成「整个复制动作抛异常」。
                qc_progCloseStale();
                tcd_progDlg = new ProgressDlg().create(max);
                qc_progSetTitle(tcd_progDlg, qcT("正在复制..."));
                var copyOk = false;

                var newComps = [];
                var newFolders = [];
                var newFootage = [];
                var newTopLevel = [];
                var tlAddedLayers = 0; // 时间轴取源时：已加入当前合成的新图层数

                // 标签颜色（1-16；0=不设置）。用下拉项携带的真实标签索引（labelIdx），
                // 而非下拉位置，避免错位；越界或不可用时视为不设置。
                // 「自动循环」时每份副本取下一个颜色（见 qc_nextAutoColor）。
                var colIndex = 0;
                var colAuto = false;
                if (myPal.grp.dupGrp.incGrp.colChk.value && myPal.grp.dupGrp.incGrp.colDrp.selection != null) {
                    var colSel = myPal.grp.dupGrp.incGrp.colDrp.selection;
                    if (qc_drpKey(myPal.grp.dupGrp.incGrp.colDrp) === QC_COLOR_AUTO) {
                        colAuto = true;
                    } else {
                        colIndex = parseInt((typeof colSel.labelIdx == "number") ? colSel.labelIdx : colSel.index + 1, 10);
                        if (!(colIndex >= 1 && colIndex <= 16)) { colIndex = 0; }
                    }
                }
                // 「自动循环」要避开源项当前的颜色，副本才不会和原合成同色
                var srcLabels = [];
                if (colAuto) {
                    for (var sl = 0; sl < selItems.length; sl++) {
                        try { srcLabels.push(selItems[sl].label); } catch (eSL) { }
                    }
                }

                try {
                    for (var c = 0; c < copies; c++) {
                        qc_progSetTitle(tcd_progDlg, qcT("正在复制..."));
                        previousComps = []; previousFolders = []; previousFootage = [];
                        tcd_copyNum = c;

                        if (myPal.grp.dupGrp.grpFldGrp.grpFldChk.value) {
                            tcd_createGroupFolder(selItems[0]);
                        }

                        var result = {};
                        var tlDupDests = {}; // 本份副本：源合成 id → 新顶层合成（时间轴引用用）
                        for (var s = 0; s < selItems.length; s++) {
                            result = tcd_duplicate(selItems[s]);
                        }

                        for (var i = 0; i < result.comps.length; i++) {
                            newComps.push(result.comps[i].dest);
                            // 源是所选顶层合成的副本记入 newTopLevel
                            for (var s2 = 0; s2 < selItems.length; s2++) {
                                if (result.comps[i].source == selItems[s2]) {
                                    newTopLevel.push(result.comps[i].dest);
                                    tlDupDests[selItems[s2].id] = result.comps[i].dest;
                                }
                            }
                        }
                        for (var i = 0; i < result.folders.length; i++) {
                            newFolders.push(result.folders[i].dest);
                        }
                        for (var i = 0; i < result.footage.length; i++) {
                            newFootage.push(result.footage[i].dest);
                        }

                        // 立即给「本份」复制项设标签颜色：放在表达式更新/时间轴加层之前，
                        // 避免中途异常导致整段上色被跳过。
                        // 注意：只给本份新项上色（newComps 等是跨份累积的，遍历它会把前面
                        // 几份的颜色一起改掉——「自动循环」下就会串色）。
                        var copyColor = colAuto ? qc_nextAutoColor(srcLabels) : colIndex;
                        if (copyColor > 0) {
                            for (var i = 0; i < result.comps.length; i++) {
                                try { result.comps[i].dest.label = copyColor; } catch (e2) { }
                            }
                            for (var i = 0; i < result.folders.length; i++) {
                                try { result.folders[i].dest.label = copyColor; } catch (e3) { }
                            }
                            for (var i = 0; i < result.footage.length; i++) {
                                try { result.footage[i].dest.label = copyColor; } catch (e4) { }
                            }
                        }

                        if (tcd_fixExp) {
                            qc_progSetTitle(tcd_progDlg, qcT("正在更新表达式..."));
                            var expComps = [];
                            for (var i = 0; i < result.comps.length; i++) {
                                expComps.push(result.comps[i].dest);
                            }
                            var errors2 = tcd_updateExpressions(expComps);
                            expErrors.push.apply(expErrors, errors2);
                        }

                        // 时间轴取源时：把本份副本自动作为新图层加入当前合成，
                        // 紧随原图层并保留其 In/Out、变换、效果等属性。
                        // 注：replaceSource 第二参数传 false——本图层的旧源（原合成）仍被
                        // 其他图层引用，若按 AE 的表达式修正语义改写会把它们的引用指向副本。
                        if (tlRecords.length > 0) {
                            for (var r2 = 0; r2 < tlRecords.length; r2++) {
                                var tlDest = tlDupDests[tlRecords[r2].source.id];
                                if (tlDest == null) continue;
                                try {
                                    var tlNewLayer = tlRecords[r2].layer.duplicate();
                                    tlNewLayer.replaceSource(tlDest, false);
                                    // layer.duplicate() 继承的是原图层的标签颜色，Layer.label 与
                                    // Item.label 相互独立，副本图层需显式上色
                                    if (copyColor > 0) {
                                        try { tlNewLayer.label = copyColor; } catch (eLyrLbl) { }
                                    }
                                    tlAddedLayers++;
                                } catch (eTL) { }
                            }
                        }

                    }
                    copyOk = true;   // 一趟都没抛异常才算「复制完成」（下面 finally 据此决定 100% 还是直接收窗）
                } catch (err) {
                    qc_alert(err);
                } finally {
                    // 进度窗的收尾收进 finally：中间任何一步抛异常，都不再留下一个
                    // 谁也关不掉的进度窗（「取消」点击本身只 hide，销毁始终由 close() 做）。
                    // 正常完成 → 拉满 100%、停一下让用户看见、再自动关窗；
                    // 取消 / 中途抛异常 → 立刻收窗，不显示 100%。
                    if (tcd_progDlg != null) {
                        if (copyOk === true && qc_progCancelled(tcd_progDlg) !== true) { tcd_progDlg.finish(qcT("复制完成")); }
                        else { tcd_progDlg.abort(qc_progCancelled(tcd_progDlg) === true ? qcT("已取消") : qcT("已中断")); }
                    }
                }

                var statusTxt = (newComps.length + newFolders.length + newFootage.length) + qcT(" 个项已复制（来源：") + selFrom + qcT("）");
                if (tlAddedLayers > 0) {
                    statusTxt = statusTxt + qcT("，并已向当前合成加入 ") + tlAddedLayers + qcT(" 个副本图层");
                }
                if (tcd_fixExp) {
                    statusTxt = statusTxt + qcT("，更新了 ") + tcd_expFixCount + qcT(" 个表达式");
                }

                if (myPal.grp.dupGrp.commonGrp.selDupChk.value) {
                    // 取消原选中，选中新顶层副本
                    for (var s = 0; s < selItems.length; s++) {
                        selItems[s].selected = false;
                    }
                    for (var i = 0; i < newTopLevel.length; i++) {
                        try { newTopLevel[i].selected = true; } catch (e5) { }
                    }
                }

                if (qc_progCancelled(tcd_progDlg) !== true) {
                    // 复制成功不弹提示（进度窗已在上面 finally 里拉满 100% 并自动关掉）：
                    // 结果只写进报告（myPal.qcLastReport）
                    qc_report(statusTxt, false);
                }
                app.endSuppressDialogs(false);
                app.endUndoGroup();

                if (expErrors.length > 0) {
                    new ExpErrWindow().run(expErrors);
                }
            }

            // -------------------- 修改合成：批量改选中合成的时长 / 帧率 / 尺寸 --------------------
            // 相关属性均可写：CompItem.duration、frameRate、width / height（1-30000）、
            // Layer.outPoint（-10800.0-10800.0）。

            // 获取要修改的合成：
            // ① 当前合成时间轴里选中的「合成图层」→ 取它们的**源合成**（即选中的那个嵌套合成）；
            // 同一个源合成被多个图层引用时只算一次
            // ② 时间轴没选合成图层时，取项目面板里选中的合成
            // 注意：不把「当前打开的这个合成」本身当目标——目标是时间轴里选中的那个嵌套合成。
            function cs_getSelectedComps() {
                var comps = [];
                var seen = {};
                var active = app.project.activeItem;
                if (active instanceof CompItem) {
                    var tlLayers = null;
                    try { tlLayers = active.selectedLayers; } catch (e) { tlLayers = null; }
                    for (var i = 0; tlLayers != null && i < tlLayers.length; i++) {
                        var src = null;
                        try { src = tlLayers[i].source; } catch (e2) { src = null; }
                        if (!(src instanceof CompItem)) { continue; }
                        var sid = null;
                        try { sid = src.id; } catch (e3) { sid = null; }
                        if (sid != null) {
                            if (seen[sid]) { continue; }
                            seen[sid] = true;
                        }
                        comps.push(src);
                    }
                }
                if (comps.length === 0) {
                    for (var j = 0; j < app.project.selection.length; j++) {
                        var item = app.project.selection[j];
                        if (item instanceof CompItem) {
                            comps.push(item);
                        }
                    }
                }
                return comps;
            }

            // 解析 时:分:秒:帧 → 秒（按合成帧率换算）
            function cs_parseDuration(durationStr, frameRate) {
                var parts = durationStr.split(":");
                if (parts.length !== 4) throw new Error(qcT("无效时长格式！请用 时:分:秒:帧"));
                var hours = parseInt(parts[0], 10) || 0;
                var minutes = parseInt(parts[1], 10) || 0;
                var seconds = parseInt(parts[2], 10) || 0;
                var frames = parseInt(parts[3], 10) || 0;
                return hours * 3600 + minutes * 60 + seconds + frames / frameRate;
            }

            // 解析宽 / 高两个输入框（正整数，AE 上限 30000）
            function cs_parseSizeWH(wStr, hStr) {
                function toInt(s) {
                    var t = String(s).replace(/^\s+|\s+$/g, "");
                    if (!/^\d+$/.test(t)) { return NaN; }
                    return parseInt(t, 10);
                }
                var width = toInt(wStr), height = toInt(hStr);
                if (isNaN(width) || isNaN(height) || width <= 0 || height <= 0) {
                    throw new Error(qcT("宽度和高度必须是正整数"));
                }
                if (width > 30000 || height > 30000) {
                    throw new Error(qcT("宽度和高度不能超过 30000"));
                }
                return [width, height];
            }

            // 解析帧率（1-99，允许小数，如 23.976 / 29.97）
            function cs_parseFrameRate(str) {
                var t = String(str).replace(/^\s+|\s+$/g, "");
                if (!/^\d+(\.\d+)?$/.test(t)) { return NaN; }
                var v = parseFloat(t);
                if (isNaN(v) || v < 1 || v > 99) { return NaN; }
                return v;
            }

            // 时长·选项1：修改所有内容，子合成穿透
            function cs_modifyAll(comp, targetDuration, processedComps, stats) {
                if (processedComps[comp.id]) return;
                processedComps[comp.id] = true;
                stats.totalComps++;

                comp.duration = targetDuration;

                for (var j = 1; j <= comp.layers.length; j++) {
                    var layer = comp.layers[j];
                    stats.totalLayers++;
                    layer.outPoint = targetDuration;

                    if (layer.source instanceof CompItem) {
                        cs_modifyAll(layer.source, targetDuration, processedComps, stats);
                    }
                }
            }

            // 时长·选项2：仅修改出点≥合成出点的图层与子合成
            function cs_modifyOverlap(comp, targetDuration, processedComps, stats) {
                if (processedComps[comp.id]) return;
                processedComps[comp.id] = true;
                stats.totalComps++;

                var originalCompDuration = comp.duration;
                comp.duration = targetDuration;

                for (var j = 1; j <= comp.layers.length; j++) {
                    var layer = comp.layers[j];
                    if (layer.outPoint >= originalCompDuration) {
                        stats.totalLayers++;
                        layer.outPoint = targetDuration;

                        if (layer.source instanceof CompItem) {
                            cs_modifyOverlap(layer.source, targetDuration, processedComps, stats);
                        }
                    }
                }
            }

            // 时长·选项3：仅修改选中合成时长，不动内容
            function cs_modifyCompOnly(comp, targetDuration, stats) {
                comp.duration = targetDuration;
                stats.totalComps++;
            }

            // 帧率：递归应用到子合成
            function cs_applyFrameRateRecursive(comp, frameRate, processedComps) {
                if (processedComps[comp.id]) return;
                processedComps[comp.id] = true;

                comp.frameRate = frameRate;

                for (var j = 1; j <= comp.layers.length; j++) {
                    var layer = comp.layers[j];
                    if (layer.source instanceof CompItem) {
                        cs_applyFrameRateRecursive(layer.source, frameRate, processedComps);
                    }
                }
            }

            // 尺寸：递归应用到子合成（ax/ay 为锚点系数：0=左/上，0.5=中，1=右/下）
            function cs_applySizeRecursive(comp, width, height, ax, ay, processedComps, errs) {
                if (processedComps[comp.id]) return;
                processedComps[comp.id] = true;

                cs_resizeComp(comp, width, height, ax, ay, errs);

                for (var j = 1; j <= comp.layers.length; j++) {
                    var layer = comp.layers[j];
                    if (layer.source instanceof CompItem) {
                        cs_applySizeRecursive(layer.source, width, height, ax, ay, processedComps, errs);
                    }
                }
            }

            // 锚点索引（0-8，行优先：左上/中上/右上/左中/居中/右中/左下/中下/右下）→ 系数
            function cs_anchorFactors(idx) {
                var axis = [0, 0.5, 1];
                var i = (typeof idx === "number" && idx >= 0 && idx <= 8) ? idx : 4;
                return { ax: axis[i % 3], ay: axis[Math.floor(i / 3)] };
            }

            // 修改合成尺寸，并按锚点平移内容：
            // 图层位置整体平移 (Δ宽*ax, Δ高*ay)，使锚点处的内容保持不动。
            // 居中锚点即 ax=ay=0.5，等价于合成设置对话框里选「居中」。
            // Property.value 只读，写入用 setValue（无关键帧）/ setValueAtTime（有关键帧）；
            // property(name) 找不到时返回 null 而不抛异常，故必须显式判空并上报，不能静默吞掉。
            function cs_resizeComp(comp, width, height, ax, ay, errs) {
                var oldW = comp.width;
                var oldH = comp.height;
                if (oldW === width && oldH === height) return;

                comp.width = width;
                comp.height = height;

                var dx = (width - oldW) * ax;
                var dy = (height - oldH) * ay;
                if (dx === 0 && dy === 0) return;

                for (var j = 1; j <= comp.layers.length; j++) {
                    var layer = comp.layers[j];
                    var tag = comp.name + " / " + layer.name;

                    // 子级图层位置相对父级坐标系（Layer.parent），父级平移会带动子级，
                    // 只平移无父级图层，避免重复平移
                    if (layer.parent != null) continue;

                    // 锁定图层原先直接跳过不平移——它留在原地，改完尺寸画面就移位；
                    // 现临时解锁、平移、再锁回（与裁剪合成同一处理）
                    var wasLocked = false;
                    try {
                        wasLocked = (layer.locked === true);
                        if (wasLocked) { layer.locked = false; }
                    } catch (eLk) { wasLocked = false; }
                    var stillLocked = false;
                    try { stillLocked = (layer.locked === true); } catch (eLk0) { stillLocked = false; }
                    if (stillLocked) {
                        errs.push(tag + qcT("：图层锁定且无法解锁，未平移"));
                        continue;
                    }
                    cs_shiftLayerBy(layer, dx, dy, errs, tag);
                    if (wasLocked) { try { layer.locked = true; } catch (eLk2) { } }
                }
            }

            // 平移单个图层：位置（含 3D 的 x/y）；相机另需平移兴趣点，否则视角会偏。
            // 写入优先直接属性访问 layer.position，
            // 找不到再按名称查找；关键帧用 setValueAtKey 逐帧写，静态用 setValue。
            function cs_shiftLayerBy(layer, dx, dy, errs, tag) {
                var pos = null;
                try { pos = layer.position; } catch (eA) { pos = null; }
                if (pos == null) { pos = cs_findProp(layer, ["ADBE Position", "Position", "position"]); }
                var done = false;
                if (pos != null) done = cs_shiftProp(pos, dx, dy, errs, tag);

                if (!done) {
                    // 回退：启用「独立尺寸」时 Position 被拆为 X/Y（matchName：ADBE Position_0 / _1）。
                    // property(name) 只向下找一层，layer 上直接找 _0/_1 找不到，必须经 Position 组取；
                    // 两种取法都试，取到哪个算哪个。
                    var px = null, py = null;
                    if (pos != null) {
                        try { px = pos.property("ADBE Position_0"); } catch (e0) { px = null; }
                        try { py = pos.property("ADBE Position_1"); } catch (e1) { py = null; }
                    }
                    if (px == null) { px = cs_findProp(layer, ["ADBE Position_0", "X Position"]); }
                    if (py == null) { py = cs_findProp(layer, ["ADBE Position_1", "Y Position"]); }
                    if (px != null && py != null) {
                        var okx = cs_shiftProp1D(px, dx, errs, tag + " (X Position)");
                        var oky = cs_shiftProp1D(py, dy, errs, tag + " (Y Position)");
                        done = (okx === true || oky === true);
                    }
                }
                if (!done) errs.push(tag + qcT("：Position 未能平移"));

                // 相机/灯光判定用 matchName；聚光灯也有 Point of Interest，
                // 只移位置不移兴趣点会改变灯头指向（画面光照跟着变），必须一起平移
                var isCamOrLight = false;
                try {
                    var mn = layer.matchName;
                    isCamOrLight = (mn === "ADBE Camera Layer" || mn === "ADBE Light Layer");
                } catch (e) { isCamOrLight = false; }
                if (isCamOrLight) {
                    // Point of Interest 不在 docs 的按名访问表中，按显示名/intercap/matchName 依次尝试；
                    // 它位于 Transform 组内，docs 说明多层级属性需逐级查找，故再加一层回退
                    var poiNames = ["Point of Interest", "pointOfInterest", "ADBE Camera Point of Interest"];
                    var poi = cs_findProp(layer, poiNames);
                    if (poi == null) {
                        var trans = cs_findProp(layer, ["ADBE Transform Group", "Transform"]);
                        if (trans != null) poi = cs_findProp(trans, poiNames);
                    }
                    if (poi != null) cs_shiftProp(poi, dx, dy, errs, tag + " (Point of Interest)");
                }
            }

            // 依次尝试多个名称取属性；property(name) 找不到返回 null
            function cs_findProp(grp, names) {
                for (var i = 0; i < names.length; i++) {
                    var p = null;
                    try { p = grp.property(names[i]); } catch (e) { p = null; }
                    if (p != null) return p;
                }
                return null;
            }

            // 平移数组型属性值（第 0 项 x、第 1 项 y，z 不动）；成功返回 true。
            // 不用 instanceof Array / slice：按索引读取并新建普通数组最稳妥。
            // 开「分离尺寸」时 Position/锚点不再是可读写 .value 的普通属性：
            // 形态是要么为分离引导属性（dimensionsSeparated=true，分量用 getSeparationFollower 取）、
            // 要么为组（子属性按序就是 X/Y/Z）——旧实现直接读写 .value 抛错后跳过，
            // 图层根本没被平移，裁完必移位；现识别这两种形态改平移 X/Y 分量。
            function cs_shiftProp(prop, dx, dy, errs, tag) {
                if (prop == null) { return false; }
                function shifted(v) {
                    if (v == null) return null;
                    var n = 0;
                    try { n = v.length; } catch (e) { n = 0; }
                    if (typeof n !== "number" || n < 2) return null;
                    var a = [];
                    for (var k = 0; k < n; k++) a.push(v[k]);
                    a[0] = a[0] + dx;
                    a[1] = a[1] + dy;
                    return a;
                }
                var split = cs_shiftSplitProp(prop, dx, dy, errs, tag);
                if (split !== null) { return split; }
                try {
                    // 表达式生效时，表达式结果每帧覆盖写入值，直接 setValue 等于没改。
                    // 仍然平移基础值/关键帧（表达式若基于 value，如 value+[x,y]，平移会透传生效），
                    // 同时明确提示需要复核，绝不静默"成功"（否则父合成里的画面悄悄位移）
                    var exprOn = false;
                    try {
                        exprOn = (prop.expressionEnabled === true) &&
                            String(prop.expression).replace(/\s+/g, "") !== "";
                    } catch (eE) { exprOn = false; }
                    var done = false;
                    if (prop.numKeys > 0) {
                        done = cs_shiftKeys(prop, shifted, errs, tag);
                    } else {
                        // 必须读「表达式前的基础值」再平移：.value 对带表达式的属性返回
                        // 表达式结果，拿它当基础值写入会把基础值污染一个 (表达式输出 − 基础值) 的偏差
                        var base = null;
                        try {
                            if (typeof prop.valueAtTime === "function") {
                                var bv = prop.valueAtTime(0, true);
                                if (bv != null && typeof bv.length === "number" && bv.length >= 2) { base = bv; }
                            }
                        } catch (eB) { base = null; }
                        if (base == null) { base = prop.value; }
                        var sv = shifted(base);
                        if (sv != null) {
                            prop.setValue(sv);
                            done = true;
                        }
                    }
                    if (done && exprOn) {
                        errs.push(tag + qcT("：属性带表达式，已平移其基础值；若表达式不基于 value（如直接引用别的图层），") +
                            qcT("画面仍会位移，请复核（补偿量 ") + Math.round(dx * 100) / 100 + "," +
                            Math.round(dy * 100) / 100 + qcT("）"));
                    }
                    return done;
                } catch (e) {
                    errs.push(tag + qcT("：") + e.toString());
                    return false;
                }
            }

            // 「分离尺寸」形态识别：返回 null 表示不是分离属性（调用方走普通路径）；
            // 否则返回 X/Y 分量是否平移成功。
            // 只用鸭子类型判断（dimensionsSeparated / numProperties），不用 instanceof——
            // ExtendScript 对宿主对象的 instanceof 不可靠，普通 Position 也可能被判成组，
            // 走进分量分支后找不到 X/Y → 整层不平移 → 裁完必移位。
            function cs_shiftSplitProp(prop, dx, dy, errs, tag) {
                var sep = false;
                try { sep = (prop.dimensionsSeparated === true); } catch (e0) { sep = false; }
                var grp = false;
                if (!sep) {
                    try { grp = (typeof prop.numProperties === "number" && prop.numProperties >= 2); } catch (e2) { grp = false; }
                }
                if (!sep && !grp) { return null; }
                var fx = null, fy = null;
                if (sep) {
                    try { fx = prop.getSeparationFollower(0); } catch (e3) { fx = null; }
                    try { fy = prop.getSeparationFollower(1); } catch (e4) { fy = null; }
                }
                if (fx == null || fy == null) {
                    // 组形态：子属性按顺序就是 X / Y（/ Z）
                    try { fx = prop.property(1); } catch (e5) { fx = null; }
                    try { fy = prop.property(2); } catch (e6) { fy = null; }
                }
                if (fx == null || fy == null) { return false; }
                var okx = cs_shiftProp1D(fx, dx, errs, tag + " (X)");
                var oky = cs_shiftProp1D(fy, dy, errs, tag + " (Y)");
                return (okx === true || oky === true);
            }

            // 读「表达式前的基础值」：.value 对带表达式的属性返回表达式结果，会把
            // 「已生效」误判成「未生效」、把基础值污染一个 (表达式输出 − 基础值) 的偏差
            function cs_readPropBase(prop) {
                try {
                    if (typeof prop.valueAtTime === "function") {
                        var bv = prop.valueAtTime(0, true);
                        if (bv != null) { return bv; }
                    }
                } catch (e) { }
                var v = null;
                try { v = prop.value; } catch (e2) { v = null; }
                return v;
            }

            // 属性整表快照：静态存表达式前基础值；关键帧存全部键值 + 插值类型/时间缓动/空间切线
            // （自动/连续空间切线由路径推导、对平移不变，只捕获手动切线）。
            function cs_snapProp(prop) {
                if (prop == null) { return null; }
                var nk = 0;
                try { nk = prop.numKeys; } catch (e0) { nk = 0; }
                var snap = { keyed: (nk > 0), spatial: false, v: null, recs: null };
                if (!(nk > 0)) {
                    snap.v = cs_readPropBase(prop);
                    return (snap.v != null) ? snap : null;
                }
                try { snap.spatial = (prop.isSpatial === true); } catch (e1) { snap.spatial = false; }
                var recs = [];
                for (var i = 1; i <= nk; i++) {
                    var rec = null;
                    try {
                        var v = prop.keyValue(i);
                        if (v != null) {
                            rec = { v: v };
                            if (snap.spatial) {
                                var auto = true, cont = true;
                                try { auto = (prop.keySpatialAutoBezier(i) === true); } catch (e2) { auto = true; }
                                try { cont = (prop.keySpatialContinuous(i) === true); } catch (e3) { cont = true; }
                                // 自动/连续切线由路径推导、对平移不变，无需捕获；只有手动切线要记下来恢复
                                if (auto !== true && cont !== true) {
                                    try { rec.it = prop.keyInSpatialTangent(i); } catch (e4) { }
                                    try { rec.ot = prop.keyOutSpatialTangent(i); } catch (e5) { }
                                }
                            }
                            try { rec.inT = prop.keyInInterpolationType(i); } catch (e6) { }
                            try { rec.outT = prop.keyOutInterpolationType(i); } catch (e7) { }
                            var bez = false;
                            try {
                                bez = (rec.inT === KeyframeInterpolationType.BEZIER) ||
                                    (rec.outT === KeyframeInterpolationType.BEZIER);
                            } catch (e8) { bez = false; }
                            if (bez) {
                                try { rec.inE = prop.keyInTemporalEase(i); } catch (e9) { }
                                try { rec.outE = prop.keyOutTemporalEase(i); } catch (e10) { }
                            }
                        }
                    } catch (e11) { rec = null; }
                    recs.push(rec);
                }
                snap.recs = recs;
                return snap;
            }

            // 把快照里的插值类型/时间缓动/空间切线写回（setValueAtKey 正常保真时是无害重写；
            // 万一值写入重置了插值，这里补回来）
            function cs_applyInterp(prop, recs) {
                if (recs == null) { return; }
                for (var i = 0; i < recs.length; i++) {
                    var r = recs[i];
                    if (r == null) { continue; }
                    var ki = i + 1;
                    try { if (r.inT != null && r.outT != null) { prop.setInterpolationTypeAtKey(ki, r.inT, r.outT); } } catch (e13) { }
                    try { if (r.inE != null && r.outE != null) { prop.setTemporalEaseAtKey(ki, r.inE, r.outE); } } catch (e14) { }
                    try { if (r.it != null && r.ot != null) { prop.setSpatialTangentsAtKey(ki, r.it, r.ot); } } catch (e15) { }
                }
            }

            // 逐关键帧平移：整表快照（值 + 插值状态）→ setValueAtKey 按索引写回 → 恢复插值状态。
            // 不用 setValueAtTime：它按浮点时间匹配关键帧——匹配不上就在旧关键帧旁
            // 插入新的线性关键帧、旧关键帧保持未平移值；匹配上了也可能把该关键帧的
            // 插值重置为线性、丢掉手动空间切线。两种情况都会改变关键帧之间的画面位置
            // （播放或看其它帧时就是「裁完移位了」），且时间指示器恰在关键帧上时
            // 裁后自校验还发现不了。
            function cs_shiftKeys(prop, shiftFn, errs, tag) {
                var snap = cs_snapProp(prop);
                if (snap == null || snap.keyed !== true || snap.recs == null) { return false; }
                var done = false;
                for (var i = 0; i < snap.recs.length; i++) {
                    if (snap.recs[i] == null) { continue; }
                    var nv = null;
                    try { nv = shiftFn(snap.recs[i].v); } catch (eF) { nv = null; }
                    if (nv != null) {
                        try { prop.setValueAtKey(i + 1, nv); done = true; } catch (e12) { }
                    }
                }
                cs_applyInterp(prop, snap.recs);
                return done;
            }

            // 平移数值型属性（独立尺寸下的 X/Y Position、X/Y 锚点等）；成功返回 true
            function cs_shiftProp1D(prop, d, errs, tag) {
                try {
                    // 与 cs_shiftProp 相同：表达式生效时写入会被覆盖，仍平移基础值并提示复核
                    var exprOn = false;
                    try {
                        exprOn = (prop.expressionEnabled === true) &&
                            String(prop.expression).replace(/\s+/g, "") !== "";
                    } catch (eE) { exprOn = false; }
                    var done = false;
                    if (prop.numKeys > 0) {
                        done = cs_shiftKeys(prop, function (v) {
                            return (typeof v === "number") ? v + d : null;
                        }, errs, tag);
                    } else {
                        // 与 cs_shiftProp 相同：读表达式前的基础值（.value 会被表达式结果污染）
                        var v = null;
                        try {
                            if (typeof prop.valueAtTime === "function") {
                                var bv1 = prop.valueAtTime(0, true);
                                if (typeof bv1 === "number") { v = bv1; }
                            }
                        } catch (eB1) { }
                        if (v == null) { v = prop.value; }
                        if (typeof v === "number") { prop.setValue(v + d); done = true; }
                        else errs.push(tag + qcT("：值不是数字，未平移"));
                    }
                    if (done && exprOn) {
                        errs.push(tag + qcT("：属性带表达式，已平移其基础值；若表达式不基于 value，画面仍会位移，请复核（补偿量 ") +
                            Math.round(d * 100) / 100 + qcT("）"));
                    }
                    return done;
                } catch (e) {
                    errs.push(tag + qcT("：") + e.toString());
                    return false;
                }
            }

            // 时长按钮
            function cs_doDuration() {
                var durationStr = myPal.grp.compSetGrp.csDurGrp.csDurTxt.text.replace(/^\s+|\s+$/g, "");
                var selectedComps = cs_getSelectedComps();
                if (selectedComps.length === 0) {
                    qc_alert(qcT("请选中合成：在时间轴里选合成图层，或在项目面板里选合成"));
                    return;
                }

                var stats = { totalComps: 0, totalLayers: 0 };
                var processedComps = {};
                var rb1 = myPal.grp.compSetGrp.csDurOptGrp.csDurRb1.value;
                var rb2 = myPal.grp.compSetGrp.csDurOptGrp.csDurRb2.value;

                // 预校验：格式正确且时长 > 0（避免把合成时长设成 0）
                try {
                    if (cs_parseDuration(durationStr, selectedComps[0].frameRate) <= 0) {
                        qc_alert(qcT("错误：时长必须大于 0！"));
                        return;
                    }
                } catch (e) {
                    qc_alert(qcT("错误：") + e.message);
                    return;
                }

                tcd_savePrefs();
                app.beginUndoGroup(qcT("修改合成时长"));
                try {
                    for (var i = 0; i < selectedComps.length; i++) {
                        var mainComp = selectedComps[i];
                        var targetDuration = cs_parseDuration(durationStr, mainComp.frameRate);

                        if (rb1) {
                            cs_modifyAll(mainComp, targetDuration, processedComps, stats);
                        } else if (rb2) {
                            cs_modifyOverlap(mainComp, targetDuration, processedComps, stats);
                        } else {
                            cs_modifyCompOnly(mainComp, targetDuration, stats);
                        }
                    }
                } catch (e) {
                    app.endUndoGroup();
                    qc_alert(qcT("错误：") + e.message);
                    return;
                }
                app.endUndoGroup();

                // 成功不弹窗：报告只留存（异常已在上方 catch 中 alert）
                qc_report(
                    qcT("完成：共修改 ") + stats.totalComps + qcT(" 个合成（含嵌套子合成），") +
                    (rb1 || rb2 ? qcT("共更新 ") + stats.totalLayers + qcT(" 个图层（含子合成图层），") : "") +
                    qcT("所有时长已对齐至：") + durationStr + qcT("。"),
                    false
                );
            }

            // 帧率按钮
            function cs_doFrameRate() {
                var frameRate = cs_parseFrameRate(myPal.grp.compSetGrp.csFpsGrp.csFpsTxt.text);
                if (isNaN(frameRate)) {
                    qc_alert(qcT("错误：帧率必须在 1-99 之间！"));
                    return;
                }
                var comps = cs_getSelectedComps();
                if (comps.length === 0) {
                    qc_alert(qcT("请选中合成：在时间轴里选合成图层，或在项目面板里选合成"));
                    return;
                }

                var processedComps = {};
                var penetrate = myPal.grp.compSetGrp.csFpsGrp.csFpsPenChk.value;

                tcd_savePrefs();
                app.beginUndoGroup(qcT("修改合成帧率"));
                try {
                    for (var i = 0; i < comps.length; i++) {
                        if (penetrate) {
                            cs_applyFrameRateRecursive(comps[i], frameRate, processedComps);
                        } else {
                            comps[i].frameRate = frameRate;
                            processedComps[comps[i].id] = true;
                        }
                    }
                } catch (e) {
                    app.endUndoGroup();
                    qc_alert(qcT("错误：") + e.message);
                    return;
                }
                app.endUndoGroup();

                var modifiedCount = 0;
                for (var id in processedComps) modifiedCount++;
                // 成功不弹窗：报告只留存（异常已在上方 catch 中 alert）
                qc_report(qcT("完成：成功修改 ") + modifiedCount + qcT(" 个合成的帧率（") + frameRate + qcT(" fps）。"), false);
            }

            // 尺寸按钮
            function cs_doSize() {
                var wStr = myPal.grp.compSetGrp.csSizeGrp.csSizeWTxt.text;
                var hStr = myPal.grp.compSetGrp.csSizeGrp.csSizeHTxt.text;
                var comps = cs_getSelectedComps();
                if (comps.length === 0) {
                    qc_alert(qcT("请选中合成：在时间轴里选合成图层，或在项目面板里选合成"));
                    return;
                }

                var size;
                try {
                    size = cs_parseSizeWH(wStr, hStr);
                } catch (e) {
                    qc_alert(qcT("错误：") + e.message);
                    return;
                }
                var width = size[0];
                var height = size[1];

                var anchorSel = myPal.grp.compSetGrp.csSizeGrp.csSizeAnchorDrp.selection;
                var af = cs_anchorFactors(anchorSel != null ? anchorSel.index : 4);
                var anchorName = anchorSel != null ? anchorSel.text : qcT("居中");

                var processedComps = {};
                var errs = [];
                var penetrate = myPal.grp.compSetGrp.csSizeGrp.csSizePenChk.value;

                tcd_savePrefs();
                app.beginUndoGroup(qcT("修改合成尺寸"));
                try {
                    for (var i = 0; i < comps.length; i++) {
                        if (penetrate) {
                            cs_applySizeRecursive(comps[i], width, height, af.ax, af.ay, processedComps, errs);
                        } else {
                            cs_resizeComp(comps[i], width, height, af.ax, af.ay, errs);
                            processedComps[comps[i].id] = true;
                        }
                    }
                } catch (e) {
                    app.endUndoGroup();
                    qc_alert(qcT("错误：") + e.message);
                    return;
                }
                app.endUndoGroup();

                var modifiedCount = 0;
                for (var id in processedComps) modifiedCount++;

                // 成功不弹窗：只有「有图层未能平移」这类问题才提示
                if (errs.length > 0) {
                    var msg = qcT("完成：修改 ") + modifiedCount + qcT(" 个合成的尺寸（锚点：") + anchorName + qcT("），") +
                        qcT("但有 ") + errs.length + qcT(" 项未能处理：\n") + errs.slice(0, 8).join("\n");
                    if (errs.length > 8) msg += "\n…";
                    qc_report(msg, true);
                } else {
                    qc_report(qcT("完成：修改 ") + modifiedCount + qcT(" 个合成的尺寸（锚点：") + anchorName + qcT("）。"), false);
                }
            }

            // 「全部应用」：按当前设置依次跑时长 / 帧率 / 尺寸，三步合进**一个**撤销组。
            //   · 三个值在**动手之前**先全部校验：任何一项不合法就一个字都不改。否则用户会拿到
            //     「时长改了、帧率没改」的半截结果，而撤销一次又会把好的那步一起撤掉；
            //   · 三步复用各自「应用」按钮**同一批助手函数**（cs_modifyAll / cs_modifyOverlap /
            //     cs_modifyCompOnly / cs_applyFrameRateRecursive / cs_resizeComp / cs_applySizeRecursive），
            //     所以口径与单点应用逐条一致：时长范围单选、帧率与尺寸各自的「穿透」、尺寸锚点；
            //   · 撤销组单独一条名字，一次 Ctrl+Z 整批回退。
            // 三个单点「应用」按钮的路径一个字节都没改（各自仍是自己的撤销组与报告）。
            function cs_doApplyAll() {
                var comps = cs_getSelectedComps();
                if (comps.length === 0) {
                    qc_alert(qcT("请选中合成：在时间轴里选合成图层，或在项目面板里选合成"));
                    return;
                }

                // ---- 校验（任何一项不通过就整体不动手）----
                var durationStr = myPal.grp.compSetGrp.csDurGrp.csDurTxt.text.replace(/^\s+|\s+$/g, "");
                try {
                    if (cs_parseDuration(durationStr, comps[0].frameRate) <= 0) {
                        qc_alert(qcT("错误：时长必须大于 0！"));
                        return;
                    }
                } catch (eDur) {
                    qc_alert(qcT("错误：") + eDur.message);
                    return;
                }

                var frameRate = cs_parseFrameRate(myPal.grp.compSetGrp.csFpsGrp.csFpsTxt.text);
                if (isNaN(frameRate)) {
                    qc_alert(qcT("错误：帧率必须在 1-99 之间！"));
                    return;
                }

                var size = null;
                try {
                    size = cs_parseSizeWH(myPal.grp.compSetGrp.csSizeGrp.csSizeWTxt.text,
                        myPal.grp.compSetGrp.csSizeGrp.csSizeHTxt.text);
                } catch (eSize) {
                    qc_alert(qcT("错误：") + eSize.message);
                    return;
                }

                // ---- 取一次选项，三步共用（与各按钮自己的读法一致）----
                var rb1 = myPal.grp.compSetGrp.csDurOptGrp.csDurRb1.value;
                var rb2 = myPal.grp.compSetGrp.csDurOptGrp.csDurRb2.value;
                var fpsPen = myPal.grp.compSetGrp.csFpsGrp.csFpsPenChk.value;
                var sizePen = myPal.grp.compSetGrp.csSizeGrp.csSizePenChk.value;
                var anchorSel = myPal.grp.compSetGrp.csSizeGrp.csSizeAnchorDrp.selection;
                var af = cs_anchorFactors(anchorSel != null ? anchorSel.index : 4);
                var anchorName = anchorSel != null ? anchorSel.text : qcT("居中");

                var durStats = { totalComps: 0, totalLayers: 0 };
                var durDone = {};
                var fpsDone = {};
                var sizeDone = {};
                var errs = [];

                tcd_savePrefs();
                app.beginUndoGroup(qcT("修改合成（全部应用）"));
                try {
                    // ① 时长（与「时长 · 应用」同一套范围单选）
                    for (var i = 0; i < comps.length; i++) {
                        var targetDuration = cs_parseDuration(durationStr, comps[i].frameRate);
                        if (rb1) {
                            cs_modifyAll(comps[i], targetDuration, durDone, durStats);
                        } else if (rb2) {
                            cs_modifyOverlap(comps[i], targetDuration, durDone, durStats);
                        } else {
                            cs_modifyCompOnly(comps[i], targetDuration, durStats);
                        }
                    }
                    // ② 帧率
                    for (var f = 0; f < comps.length; f++) {
                        if (fpsPen) {
                            cs_applyFrameRateRecursive(comps[f], frameRate, fpsDone);
                        } else {
                            comps[f].frameRate = frameRate;
                            fpsDone[comps[f].id] = true;
                        }
                    }
                    // ③ 尺寸
                    for (var s = 0; s < comps.length; s++) {
                        if (sizePen) {
                            cs_applySizeRecursive(comps[s], size[0], size[1], af.ax, af.ay, sizeDone, errs);
                        } else {
                            cs_resizeComp(comps[s], size[0], size[1], af.ax, af.ay, errs);
                            sizeDone[comps[s].id] = true;
                        }
                    }
                } catch (eAll) {
                    app.endUndoGroup();
                    qc_alert(qcT("错误：") + eAll.message);
                    return;
                }
                app.endUndoGroup();

                var fpsCount = 0;
                for (var fid in fpsDone) { fpsCount++; }
                var sizeCount = 0;
                for (var sid in sizeDone) { sizeCount++; }

                // 报告：三步各一行（与各自「应用」按钮的报告同一套说法），有问题才弹窗
                var msg = qcT("完成：共修改 ") + durStats.totalComps + qcT(" 个合成（含嵌套子合成），") +
                    (rb1 || rb2 ? qcT("共更新 ") + durStats.totalLayers + qcT(" 个图层（含子合成图层），") : "") +
                    qcT("所有时长已对齐至：") + durationStr + qcT("。") +
                    "\n" + qcT("完成：成功修改 ") + fpsCount + qcT(" 个合成的帧率（") + frameRate + qcT(" fps）。") +
                    "\n" + qcT("完成：修改 ") + sizeCount + qcT(" 个合成的尺寸（锚点：") + anchorName + qcT("）。");
                if (errs.length > 0) {
                    msg += "\n" + qcT("但有 ") + errs.length + qcT(" 项未能处理：\n") + errs.slice(0, 8).join("\n");
                    if (errs.length > 8) { msg += "\n…"; }
                }
                qc_report(msg, errs.length > 0);
            }

            // 图层是否「已是预合成」：其源为合成（CompItem）即为预合成图层
            function isPreCompLayer(layer) {
                try { return layer.source instanceof CompItem; } catch (e) { return false; }
            }

            // 项目内是否已有同名项（不区分大小写；新建项与 AE 一样落在根/当前文件夹层级，
            // 但重名在整个项目里都会造成混淆，故按全项目判断）
            function itemNameTaken(name) {
                var target = name.toLowerCase();
                var n = app.project.numItems;
                for (var i = 1; i <= n; i++) {
                    try {
                        if (app.project.item(i).name.toLowerCase() === target) return true;
                    } catch (e) { }
                }
                return false;
            }

            // 预合成命名：被打包的图层本身已是预合成时，给新名称加后缀 _1、_2…
            // （取项目内第一个未占用的编号，避免与源合成同名）；否则原样返回
            function preCompName(baseName, layer) {
                if (!isPreCompLayer(layer)) return baseName;
                var k = 1;
                while (itemNameTaken(baseName + "_" + k)) k++;
                return baseName + "_" + k;
            }

            function getSelLayers(comp) {
                var arr = [];
                for (var i = 0; i < comp.selectedLayers.length; i++) {
                    arr.push(comp.selectedLayers[i]);
                }
                return arr;
            }

            function getSpan(layers) {
                // 以图层 In/Out 点（时间轴可见范围）为基准，而非 startTime
                var minStart = layers[0].inPoint;
                var maxEnd = layers[0].outPoint;
                for (var i = 1; i < layers.length; i++) {
                    var endTime = layers[i].outPoint;
                    if (layers[i].inPoint < minStart) minStart = layers[i].inPoint;
                    if (endTime > maxEnd) maxEnd = endTime;
                }
                var dur = maxEnd - minStart;
                if (dur <= 0 || isNaN(dur)) dur = 5;
                return { start: minStart, duration: dur };
            }

            // ---------------- 预合成：原父级重新绑定 ----------------
            // 需求：创建合成时，如果所选图层本来就挂在某个父级下（父级没被一起选中），
            // 新预合成图层创建后要重新挂回同一个父级 ——「图层挂在控制空层下 → 预合成」
            // 这种工作流不该按一下就断链（断链后图层不再跟随父级，父级一动就露馅）。
            // 四条实现约束：
            // ① 父级只能在打包前记下来：Layer 引用不能跨图层栈变动持有，
            // 所以只记 id（AE 22+）与名字，绑定前用 unpc_findLayer / pre_findById 现场重取。
            // ② 一层预合成只能有一个父级：只有整批被打包的图层**共同挂同一个父级**、
            // 且该父级本身没被打包时才绑；父级各不相同（混合选择）或有的图层没父级时不绑。
            // ③ **新合成里的内容是否落回原位**决定预合成图层怎么挂回父级（这是两条互斥的路）：
            //   · 父级不在这一批里 → 副本手里只有「相对父级」的本地变换值。pre_carriers 会把
            //     父级那一层变换（含父级自己的父级链）在新合成里用空层还原出来，把副本挂上去 →
            //     内容落回原位（少了这一步，新合成里的内容会落到画幅外、打开什么都看不见）。
            //     这时预合成图层必须**保持世界位置**挂回父级，否则那一层变换叠加两次、画面翻倍位移。
            //   · 父级变换搬不进去（读不到属性 / 建不出空层 / 回读对不上）→ 内容还在父级相对坐标上，
            //     只能照旧让父级变换作用到预合成图层上（pre_bindParent 的「保持本地值」那条路）。
            // ④ 绑父级不能改画面：两条路都要回读世界坐标校验，不成立就撤销并如实汇报，
            // 绝不静默把画面摆错。校验只在锚点图层变换是静态数值时可靠（带动画时两侧时间基准不同，
            // 世界坐标本来就不该相等），不可靠时跳过校验、按默认方式绑定。

            // 预合成打包的累计结果（bpc_doPreComp 开始时清零、结束时汇报）
            // ok / fail / errs：父级重绑
            // fallback：走了「摘父级 / 关撤销组」的回退复制（AE 拒绝在撤销组里复制带父级
            // 或链接表达式的图层，见 pre_copyIntoComp）
            // linkOk / linkFail：新合成内部重建的父子链接（linkFail = 没能重建的处数）
            // matteOk / matteFail / matteOut：轨道遮罩（matteOut = 遮罩层没被打包进来又没法承接）
            // chainFail：父级被别的包打包走了、但那一层变换搬不过去（只能保住最近一层）的处数
            // mismatch：要打包的图层与记录对不上（AE 的 Layer 引用跨图层栈变动后解析到了别的图层）
            // vis：显示开关被 AE 自动关掉后按原样还原的处数
            // carrierOk / carrierKeep / carrierFail：外部父级的变换搬进新合成（见 pre_carriers）
            //   carrierOk = 落回原位的处数；carrierKeep = 留在新合成里的载体空层组数
            //   （副本变换值能烘焙时就烘焙掉、不留空层）；carrierFail = 没搬成的处数
            //   carrierKeepAnim = 因为**父级自己带关键帧 / 表达式**而必须留载体的组数（靠它跟随原动画）
            //   carrierKeepHard = 父级是静态的、但副本的变换值反算不了（带关键帧且父级不是纯平移等）的组数
            // innerErrs：内部结构未能重建的原因（最多 3 条）
            var pre_bindStat = { ok: 0, fail: 0, errs: [], fallback: 0,
                                 linkOk: 0, linkFail: 0, matteOk: 0, matteFail: 0, matteOut: 0,
                                 chainFail: 0, mismatch: 0, vis: 0, innerErrs: [],
                                 carrierOk: 0, carrierKeep: 0, carrierFail: 0,
                                 carrierKeepAnim: 0, carrierKeepHard: 0 };
            function pre_bindStatReset() {
                pre_bindStat.ok = 0; pre_bindStat.fail = 0; pre_bindStat.errs = []; pre_bindStat.fallback = 0;
                pre_bindStat.linkOk = 0; pre_bindStat.linkFail = 0;
                pre_bindStat.matteOk = 0; pre_bindStat.matteFail = 0; pre_bindStat.matteOut = 0;
                pre_bindStat.chainFail = 0; pre_bindStat.mismatch = 0; pre_bindStat.vis = 0; pre_bindStat.innerErrs = [];
                pre_bindStat.carrierOk = 0; pre_bindStat.carrierKeep = 0; pre_bindStat.carrierFail = 0;
                pre_bindStat.carrierKeepAnim = 0; pre_bindStat.carrierKeepHard = 0;
            }
            // 内部结构（父子链接 / 轨道遮罩 / 外部父级变换）没能照原样重建的处数（报告里的数字）
            function pre_innerCount() {
                return pre_bindStat.linkFail + pre_bindStat.matteFail + pre_bindStat.matteOut +
                       pre_bindStat.chainFail + pre_bindStat.mismatch + pre_bindStat.carrierFail;
            }
            // 内部结构真的没能照原样重建 → 结果里必须说出来（处数与上面那行**用同一个来源**，
            // 不然会出现「说 N 处、却列了 N+1 条原因」这种自相矛盾的报告）
            function pre_innerProblem() {
                return pre_innerCount() > 0;
            }
            function pre_bindStatAdd(ok, why) {
                if (ok) { pre_bindStat.ok++; return; }
                pre_bindStat.fail++;
                if (pre_bindStat.errs.length < 3) { pre_bindStat.errs.push(why); }
            }

            function pre_layerName(layer) {
                try { var v = layer.name; return (v == null) ? "" : String(v); } catch (e) { return ""; }
            }

            // 两个图层标识是否同一个：id 优先（AE 22+），取不到 id 时退回名字
            function pre_sameLayer(aId, aName, bId, bName) {
                if (aId != null && bId != null) { return aId === bId; }
                if (aName !== "" && bName !== "") { return aName === bName; }
                return false;
            }

            // child 的父级是不是 parent（id 优先，退回名字）
            function pre_isParentedTo(child, parent) {
                try {
                    var p = child.parent;
                    if (p == null) { return false; }
                    return pre_sameLayer(unpc_layerId(p), pre_layerName(p), unpc_layerId(parent), pre_layerName(parent));
                } catch (e) { return false; }
            }

            // ---------------- 创建合成：新合成内部的父子链接 / 轨道遮罩 / 显示开关 ----------------
            // 「创建合成」是把选中的图层**复制**进新合成、再用一个预合成图层替换原来那批图层。
            // 需求：选中 A、B、C（B 的父级是 A、C 的父级是 B，A 与 B 的轨道遮罩
            // 都指定到 C）点「创建合成」以后，新合成里应当是「B_1 ← A_1、C_1 ← B_1、
            // A_1/B_1 的遮罩都指向 C_1」，并且画面与原来没有区别；解除合成时显示开关也不能被乱动。
            // 为什么必须显式重建（不能指望宿主把关系带过来）：
            //   · 父级：我们自底向上逐个复制，父级更靠上、**复制的时候还没进新合成** → 副本父级为空，
            //     而副本手里是「相对父级的本地变换值」→ 少了父级那一层变换，画面就与原样不一致；
            //   · 轨道遮罩：AE 23.0+ 的遮罩是**图层引用**，跨合成复制后要么悬空指回源合成、要么丢类型；
            //   · 显示开关：AE 在图层**成为轨道遮罩层**时会把它的显示自动关掉（经典行为），
            //     没人还原它，新合成里的那一层就凭空消失了 —— 用户看到的「最高级父级 A 的显示被关闭」
            //     正是这种被自动关掉的开关在解除合成之后又跟着副本回到了父合成。
            // 打包前先把这三样记下来（只记 id 与名字：Layer 引用不能跨图层栈变动持有），
            // 等所有副本都进了新合成再照原样重建。

            // 图层的「显示」开关快照 / 还原（读不到就返回 null / 不动它）
            function pre_snapEnabled(layer) {
                try { return (layer.enabled === true); } catch (e) { return null; }
            }
            function pre_restoreEnabled(layer, want) {
                if (layer == null || want == null) { return false; }
                try { if ((layer.enabled === true) === want) { return false; } } catch (e0) { return false; }
                try { layer.enabled = want; return true; } catch (e1) { return false; }
            }

            // 变换快照（按**属性名**存，不绑定原图层的属性对象）。
            // 为什么不用 unpc_snapXform：那个快照里存的是属性对象本身（`{ prop: p, state }`），
            // 只能还原回**同一个图层**；而「父级被另一个包打包走了」时，要把那一层的变换搬到
            // 新建的预合成图层上 —— 那时原图层的属性对象已经不可用了，必须按名字存、按名字写回。
            function pre_snapXformNames(layer) {
                var out = [];
                var tg = null;
                try { tg = layer.property("ADBE Transform Group"); } catch (e0) { return out; }
                if (tg == null) { return out; }
                var names = unpc_xformNames();
                for (var i = 0; i < names.length; i++) {
                    var p = null;
                    try { p = tg.property(names[i]); } catch (e1) { p = null; }
                    if (p == null) { continue; }
                    var st = null;
                    try { st = unpc_propState(p); } catch (e2) { st = null; }
                    if (st == null) { continue; }
                    out.push({ name: names[i], state: st });
                }
                return out;
            }

            // 把按名字存的变换快照写到某个图层上（跨图层可用）
            function pre_restoreXformNames(layer, snaps) {
                if (layer == null || snaps == null || snaps.length === 0) { return false; }
                var tg = null;
                try { tg = layer.property("ADBE Transform Group"); } catch (e0) { return false; }
                if (tg == null) { return false; }
                for (var i = 0; i < snaps.length; i++) {
                    var p = null;
                    try { p = tg.property(snaps[i].name); } catch (e1) { p = null; }
                    if (p == null) { continue; }
                    try { unpc_propRestore(p, snaps[i].state); } catch (e2) { }
                }
                return true;
            }

            // 把「整批图层的结构记录」换算成「**这一个包**里的记录」——这是逐个模式的关键一步。
            // 记录的 parentIdx / matteIdx 是整批 targets 里的下标；而一个包只吃掉其中一部分图层，
            // 所以必须重算：
            //   · 引用对象也在**这个包**里 → 保留下标（换算成包内下标），打包后在新合成内部重建；
            //   · 引用对象不在这个包里（哪怕它也在本次选择里、只是被打进了别的包）→ 下标清空，
            //     但名字/id/变换快照/遮罩类型照旧留着 —— 于是它按**外部**引用处理：新建的预合成图层
            //     会把它承接回来（父级绑回去、遮罩指向它或它的替身，见 pre_finishPacks）。
            // 不这么做的话，包内下标会越界（`recs[parentIdx]` 是 undefined）—— 那正是用户那次
            // 「成功 1 个、失败 2 个 + TypeError: undefined 不是对象」的来源。
            function pre_localizeRecs(recs, idxs) {
                var out = [];
                var i, j;
                for (i = 0; i < idxs.length; i++) {
                    var r = recs[idxs[i]];
                    if (r == null) { continue; }
                    var lr = { name: r.name, id: r.id, enabled: r.enabled, selfMat: r.selfMat,
                               hasParent: r.hasParent, parentName: r.parentName, parentId: r.parentId,
                               parentIdx: null, parentSnap: r.parentSnap, parent3D: r.parent3D,
                               parentMat: r.parentMat, parentChain: r.parentChain,
                               matteType: r.matteType, matteName: r.matteName, matteId: r.matteId,
                               matteIdx: null, matteEnabled: r.matteEnabled };
                    for (j = 0; j < idxs.length; j++) {
                        if (j === i) { continue; }
                        if (r.parentIdx != null && r.parentIdx === idxs[j]) { lr.parentIdx = j; }
                        if (r.matteIdx != null && r.matteIdx === idxs[j]) { lr.matteIdx = j; }
                    }
                    out.push(lr);
                }
                return out;
            }

            // 记录里某个下标对应的图层名（越界 / 取不到时给 "?"）——只用于提示文本，
            // 但绝不允许把整个包搞崩：越界下标会读到 undefined，直接取 .name 就是
            // 「TypeError: undefined 不是对象」。
            function pre_recName(recs, idx) {
                if (recs == null || idx == null) { return "?"; }
                if (idx < 0 || idx >= recs.length) { return "?"; }
                var r = recs[idx];
                if (r == null || r.name == null) { return "?"; }
                return r.name;
            }

            // ---------------- 外部父级的变换搬进新合成（载体空层） ----------------
            // 要解决的问题：父级没被一起选中时，副本带的是**相对父级的本地变换值**（copyToComp 复制
            // 变换值，不是世界变换），少了父级那一层变换。留在父合成里看画面是对的（新建的预合成图层
            // 承接了父级），但**新合成内部**的内容落在父级相对坐标上 —— 父级离得远时整层都在画幅外，
            // 打开新合成什么都看不见。
            // 做法：把父级那一层变换在新合成里用空层还原出来（父级自己还有父级 → 一路到根、逐级成链），
            // 副本挂到最里那一级下面（本地值原样、父级变换生效）→ 新合成里的内容落回原位。
            // 变换按**属性名**搬（unpc_xformNames，含 3D / 斜切 / 关键帧 / 表达式），不自己做矩阵分解：
            // 宿主怎么表达就怎么搬，搬完用**打包前量下的世界变换**回读校验，对不上就撤掉、如实汇报。
            // 副本变换值是静态数值时再往前一步：挂上去之后「保持画面不动地摘掉父级」
            // （宿主会把父级那一层变换写进副本的变换值）→ 载体不必留在合成里，免得跟「解除合成」
            // 互相牵扯；宿主不这么做就老老实实把载体留着（内容仍然在原位）。

            // 图层在合成空间里的仿射变换（3 个探针点；相机 / 灯光等读不到 → null）。
            // 探针步长取 100：容差 0.5px 换算到缩放 / 旋转上是 0.5%，够严又不至于被浮点噪声绊倒。
            var PRE_PROBE_STEP = 100;
            function pre_worldMat(layer) {
                var o = pre_worldPoint(layer, [0, 0]);
                if (o == null) { return null; }
                var u = pre_worldPoint(layer, [PRE_PROBE_STEP, 0]);
                var v = pre_worldPoint(layer, [0, PRE_PROBE_STEP]);
                if (u == null || v == null) { return null; }
                return { o: [o[0], o[1]], u: [u[0] - o[0], u[1] - o[1]], v: [v[0] - o[0], v[1] - o[1]] };
            }

            // 回读校验：图层现在的世界变换与记录的那一份一致吗（读不到 → true = 不阻拦）
            function pre_worldMatOk(layer, mat) {
                if (mat == null) { return true; }
                var got = pre_worldMat(layer);
                if (got == null) { return true; }
                var eps = 0.5;
                return (Math.abs(got.o[0] - mat.o[0]) <= eps && Math.abs(got.o[1] - mat.o[1]) <= eps &&
                        Math.abs(got.u[0] - mat.u[0]) <= eps && Math.abs(got.u[1] - mat.u[1]) <= eps &&
                        Math.abs(got.v[0] - mat.v[0]) <= eps && Math.abs(got.v[1] - mat.v[1]) <= eps);
            }

            // 图层的变换是不是「静态数值」：没有关键帧 / 没有表达式 / 不是分离尺寸。
            // 父级链是不是静态，决定了能不能把父级变换**烘焙**进副本：链上任何一级带动画，
            // 父级的世界变换就随时间变，烘焙只会把画面冻在打包那一刻 —— 那种情形必须靠载体跟随原动画。
            function pre_chainStatic(layer) {
                var tg = null;
                try { tg = layer.property("ADBE Transform Group"); } catch (e) { return false; }
                if (tg == null) { return false; }
                var names = unpc_xformNames();
                for (var i = 0; i < names.length; i++) {
                    var p = null;
                    try { p = tg.property(names[i]); } catch (e2) { p = null; }
                    if (p == null) { continue; }
                    try { if (p.dimensionsSeparated) { return false; } } catch (e3) { }
                    try { if (p.isTimeVarying) { return false; } } catch (e4) { return false; }
                    try { if (p.expressionEnabled && p.expression !== "") { return false; } } catch (e5) { }
                }
                return true;
            }

            // 打包前把「父级链」记下来：从直接父级往上走到根，每一级记名字 / id / 3D / 本地变换快照。
            // 为什么整条链都要：图层在新合成里的世界位置 = 链上每一级变换的复合 ——
            // 只搬直接父级那一级的话，父级自己还有父级时位置照样不对。
            function pre_snapChain(par) {
                var out = [];
                var cur = par, guard = 0;
                while (cur != null && guard < 12) {
                    var rec = { name: pre_layerName(cur), id: unpc_layerId(cur), is3D: null,
                                xform: pre_snapXformNames(cur), startTime: null, inPoint: null, outPoint: null,
                                isStatic: pre_chainStatic(cur) };
                    try { rec.is3D = (cur.threeDLayer === true); } catch (e3d) { rec.is3D = null; }
                    try { rec.startTime = cur.startTime; } catch (eST) { rec.startTime = null; }
                    try { rec.inPoint = cur.inPoint; } catch (eIP) { rec.inPoint = null; }
                    try { rec.outPoint = cur.outPoint; } catch (eOP) { rec.outPoint = null; }
                    out.push(rec);
                    try { cur = cur.parent; } catch (eP) { cur = null; }
                    guard++;
                }
                return out;
            }

            // 载体空层的名字：带上被替代的那一层的名字，时间轴上看得懂它在替代谁
            function pre_carrierName(ancName) {
                return qcT("父级变换") + "·" + ancName;
            }

            // 在新合成里把一组「外部父级链」还原成空层：从根往下逐级建，每级带上那一级的本地变换，
            // 逐级挂链（本地值原样）→ 链条复合出的世界变换 = 原父级的世界变换。
            // 返回 { ok, inner, why }：inner = 最里那一级（副本挂它下面）。
            // 载体一律**挪到合成最下方**：它们只承载变换、不渲染，不能挡在副本前面
            // （packLayers 还要用新合成第 1 层当锚点副本去量内容原点）。
            function pre_buildCarriers(comp, grp) {
                var chain = grp.chain;
                if (chain == null || chain.length === 0) { return { ok: false, inner: null, why: qcT("没记下父级链") }; }
                var made = [];
                var last = null;
                for (var i = chain.length - 1; i >= 0; i--) {
                    var nl = null;
                    try { nl = comp.layers.addNull(comp.duration); } catch (eN) { nl = null; }
                    if (nl == null) { return { ok: false, inner: null, why: qcT("空层建不出来") }; }
                    made.push(nl);
                    try { nl.name = pre_carrierName(chain[i].name); } catch (eNm) { }
                    try { if (chain[i].is3D === true) { nl.threeDLayer = true; } } catch (e3d2) { }
                    if (chain[i].xform == null || chain[i].xform.length === 0) {
                        return { ok: false, inner: null, why: qcT("读不到那一级的变换属性") };
                    }
                    pre_restoreXformNames(nl, chain[i].xform);
                    // 时间范围跟着原图层走：父级被裁过时，链条的生效区间也要一致
                    try { if (chain[i].startTime != null) { nl.startTime = chain[i].startTime; } } catch (eST2) { }
                    try { if (chain[i].inPoint != null) { nl.inPoint = chain[i].inPoint; } } catch (eIP2) { }
                    try { if (chain[i].outPoint != null) { nl.outPoint = chain[i].outPoint; } } catch (eOP2) { }
                    if (last != null) {
                        var why = pre_parentKeepingLocal(nl, last, null);
                        if (why !== "") { return { ok: false, inner: null, why: why }; }
                    }
                    last = nl;
                }
                for (var m = 0; m < made.length; m++) {
                    try { made[m].moveToEnd(); } catch (eME) { }
                }
                return { ok: true, inner: last, why: "" };
            }

            // 一条父级链是不是**整体静态**（每一级都没有关键帧 / 表达式 / 分离尺寸）。
            // 只有整体静态时，父级的世界变换才不随时间变，把它烘焙进副本才是安全的。
            function pre_chainIsStatic(chain) {
                if (chain == null || chain.length === 0) { return false; }
                for (var i = 0; i < chain.length; i++) {
                    if (chain[i] == null || chain[i].isStatic !== true) { return false; }
                }
                return true;
            }

            // 撤掉一组载体空层（从最里那一级往上走；链条上只有载体，走到没有父级为止）
            function pre_carrierDrop(inner) {
                var cur = inner, guard = 0;
                while (cur != null && guard < 16) {
                    var up = null;
                    try { up = cur.parent; } catch (eP) { up = null; }
                    try { cur.remove(); } catch (eR) { }
                    cur = up;
                    guard++;
                }
            }

            // 副本的变换值是不是「静态数值」（能安全地被宿主改写成世界值）。
            // 关键帧 / 表达式 / 分离尺寸都不行：宿主改写它们没有可靠结果。
            function pre_canBakeOff(copy) {
                var tg = null;
                try { tg = copy.property("ADBE Transform Group"); } catch (e) { return false; }
                if (tg == null) { return false; }
                var names = unpc_xformNames();
                for (var i = 0; i < names.length; i++) {
                    var p = null;
                    try { p = tg.property(names[i]); } catch (e2) { p = null; }
                    if (p == null) { continue; }
                    try { if (p.dimensionsSeparated) { return false; } } catch (e3) { }
                    try { if (p.isTimeVarying) { return false; } } catch (e4) { }
                    try { if (p.expressionEnabled && p.expression !== "") { return false; } } catch (e5) { }
                    try { var dummy = p.value; } catch (e6) { return false; }
                }
                return true;
            }

            // 「保持画面不动地摘掉父级」：宿主会把父级那一层变换写进副本的变换值（= 烘焙）。
            // **不要用 `setParentWithJump(null)`**：那个重载未必接受 null（会抛错），一抛错这里就静默失败、
            // 载体只好留在新合成里 —— 症状就是「新建出来的合成里多一个父级变换空对象」。
            // 改用一个**真实图层**当桥：
            //   ① 临时建一个恒等变换的空层 Q（锚点 0 / 位置 0 / 缩放 100 / 旋转 0）；
            //   ② 把副本「保持画面不动地」挂到 Q 下 —— 宿主写出的补偿值正好是
            //      「Q 的世界变换⁻¹ ∘ 副本原来的世界变换」= 恒等⁻¹ ∘ (父级变换 ∘ 本地值)
            //      = 父级变换 ∘ 本地值，**就是我们要的烘焙结果**；
            //   ③ 删掉 Q（删父级不会反过来改子图层的值）→ 副本自己的值就是世界值，内容仍在原位。
            // 全程只用到宿主一定支持的 `setParentWithJump(真实图层)`；做完用世界变换回读校验，
            // 对不上就还原成调用前的样子并返回 false，由调用方决定（宁可留着载体，也不摆错画面）。
            function pre_bakeOffParent(comp, copy, wantMat) {
                var snap = unpc_snapXform(copy);
                if (snap == null || snap.length === 0) { return false; }
                var q = null;
                try { q = comp.layers.addNull(comp.duration); } catch (e0) { q = null; }
                if (q == null) { return false; }
                try { q.threeDLayer = (copy.threeDLayer === true); } catch (e3) { }
                if (pre_zeroXform(q) !== "") { try { q.remove(); } catch (eR0) { } return false; }
                var okJump = false;
                if (unpc_parentWithJump(copy, q) === "") {
                    try { okJump = (copy.parent != null) && (copy.parent.id === q.id); } catch (eP) { okJump = false; }
                }
                if (okJump) { try { q.remove(); } catch (eR1) { } }
                var free = false;
                try { free = (copy.parent == null); } catch (e2) { free = false; }
                if (!okJump) { try { q.remove(); } catch (eR2) { } }
                if (!free || !okJump || !pre_worldMatOk(copy, wantMat)) {
                    try { copy.parent = null; } catch (e4) { }
                    unpc_restoreXform(copy, snap);
                    return false;
                }
                return true;
            }

            // 把图层的变换写成恒等（锚点 0 / 位置 0 / 缩放 100 / 旋转 0；3D 图层按分量数补齐）。
            // 返回 "" = 成功，否则是失败原因。
            function pre_zeroXform(layer) {
                var tg = null;
                try { tg = layer.property("ADBE Transform Group"); } catch (e) { return qcT("读不到变换属性"); }
                if (tg == null) { return qcT("读不到变换属性"); }
                // [属性名, 前两个分量的目标值, 第三个分量的目标值（null = 该属性只有两个分量）]
                var specs = [["ADBE Anchor Point", 0, 0], ["ADBE Position", 0, 0], ["ADBE Scale", 100, 100],
                             ["ADBE Rotate Z", 0, null], ["ADBE Orientation", 0, 0],
                             ["ADBE Rotate X", 0, null], ["ADBE Rotate Y", 0, null]];
                for (var i = 0; i < specs.length; i++) {
                    var p = null;
                    try { p = tg.property(specs[i][0]); } catch (e2) { p = null; }
                    if (p == null) { continue; }
                    var cur = null;
                    try { cur = p.value; } catch (e3) { continue; }
                    var v = specs[i][1];
                    if (cur instanceof Array && cur.length > 1) {
                        v = [];
                        for (var d = 0; d < cur.length; d++) {
                            v.push((d < 2 || specs[i][2] == null) ? specs[i][1] : specs[i][2]);
                        }
                    }
                    try { p.setValue(v); } catch (e4) { }
                }
                return "";
            }

            // 父级的世界变换是不是「纯平移」（探针步长 100 → 恒等线性部分 = (100,0) / (0,100)）
            function pre_matIsTranslation(mat) {
                if (mat == null) { return false; }
                var eps = 0.5;
                return (Math.abs(mat.u[0] - PRE_PROBE_STEP) <= eps && Math.abs(mat.u[1]) <= eps &&
                        Math.abs(mat.v[0]) <= eps && Math.abs(mat.v[1] - PRE_PROBE_STEP) <= eps);
            }

            // 手工把「纯平移的父级世界变换」加到副本的位置上（关键帧整体平移，时间 / 插值 / ease 原样保留）。
            // 用在副本自己的变换值不是静态数值（带关键帧 / 表达式）的时候 —— 宿主反算那条路改不动它们。
            // 前提「父级的世界变换是纯平移」：那父级对本图层的净作用就是一个平移量，
            // 而平移正是「位置」能精确表达的东西（副本自己的旋转 / 缩放不用动）。
            // **调用方要先把父级摘掉**，这里再按「当前世界位置与目标位置之差」补 —— 顺序不能反：
            // 摘父级时宿主补不补，各家实现不一样（补了差值就是 0，不补差值正好是父级的平移量），
            // 先摘、再量、再补，两种宿主都对。
            function pre_bakeByOffset(copy, parentMat, wantMat) {
                if (!pre_matIsTranslation(parentMat)) { return false; }
                var got = pre_worldMat(copy);
                if (got == null || wantMat == null) { return false; }
                var dx = wantMat.o[0] - got.o[0];
                var dy = wantMat.o[1] - got.o[1];
                if (Math.abs(dx) <= 0.01 && Math.abs(dy) <= 0.01) { return true; }   // 摘父级时已经补好了
                var tg = null;
                try { tg = copy.property("ADBE Transform Group"); } catch (e) { return false; }
                if (tg == null) { return false; }
                var p = null;
                try { p = tg.property("ADBE Position"); } catch (e2) { p = null; }
                if (p == null) { return false; }
                try { if (p.dimensionsSeparated) { return false; } } catch (e3) { return false; }
                var st = unpc_propState(p);
                if (st == null || st.expr != null) { return false; }   // 位置带表达式：不动它
                var shift = function (v) {
                    if (!(v instanceof Array)) { return v; }
                    var out = v.slice();
                    out[0] = out[0] + dx;
                    out[1] = out[1] + dy;
                    return out;
                };
                if (st.hasKeys && st.keys.length > 0) {
                    for (var i = 0; i < st.keys.length; i++) { st.keys[i].v = shift(st.keys[i].v); }
                } else if (st.value != null) {
                    st.value = shift(st.value);
                } else {
                    return false;
                }
                try { unpc_propRestore(p, st); } catch (e4) { return false; }
                return true;
            }

            // 把外部父级的变换搬进新合成，并把相关副本挂上去（内容落回原位）。
            // 同一层父级的多个子图层共用一组载体。三段式：
            //   ① 建载体 + 挂副本 + 回读校验（只挂链接、不动副本的变换值，所以能干净退回）；
            //   ② 有任何一处不成立 → **整批退回**（副本摘回、载体撤掉），交给老路：
            //      混着用会双重变换，比原样不对更糟；
            //   ③ 全部成立 → 副本变换值是静态数值的就把父级变换烘焙进副本（载体不必留在合成里，
            //      免得跟「解除合成」互相牵扯），动不了的把载体留着（内容仍在原位）。
            // 返回 { all, ok, keep, fail }：all = 这批图层的外部父级**全部**搬成了
            // （收尾据此决定预合成图层怎么挂回父级：搬成了就「保持世界位置」挂，没搬成得走老路）。
            function pre_carriers(comp, recs, copies, out) {
                var res = { all: true, ok: 0, keep: 0, fail: 0, keepAnim: 0, keepHard: 0 };
                var groups = [];
                var i, j, k;
                for (i = 0; i < recs.length; i++) {
                    if (recs[i].parentIdx != null) { continue; }   // 父级也在这批里 → 新合成内部重建
                    if (!recs[i].hasParent) { continue; }          // 本来就没有父级
                    if (recs[i].parentId == null && (recs[i].parentName == null || recs[i].parentName === "")) {
                        // 连名字都没有 → 说不了「父级是谁」，那就说清「是哪一层的父级」；
                        // quiet = 这一组的原因已经说过一次了，阶段① 不要再记一条
                        // （处数按组算，理由却列两条 → 报告自己跟自己打架）
                        pre_innerNote(out, qcT("「") + recs[i].name +
                            qcT("」的父级读不出来（id 与名字都没有），新合成里的位置无法还原"));
                        groups.push({ id: null, name: "?", mat: null, chain: null, idxs: [i], quiet: true });
                        continue;
                    }
                    var g = null;
                    for (j = 0; j < groups.length; j++) {
                        if (pre_sameLayer(groups[j].id, groups[j].name, recs[i].parentId, recs[i].parentName)) { g = groups[j]; break; }
                    }
                    if (g == null) {
                        g = { id: recs[i].parentId, name: recs[i].parentName, mat: recs[i].parentMat,
                              chain: recs[i].parentChain, idxs: [] };
                        groups.push(g);
                    }
                    g.idxs.push(i);
                }

                // ① 建载体 + 挂副本 + 回读校验
                var entries = [];
                for (k = 0; k < groups.length; k++) {
                    var grp = groups[k];
                    var ent = { grp: grp, inner: null, list: [], ok: true, chainStatic: pre_chainIsStatic(grp.chain) };
                    entries.push(ent);
                    if (grp.mat == null) {
                        // 父级在世界里的位置读不出来（相机 / 灯光之类的父级没有 sourcePointToComp）→
                        // 搬了也没法校验，宁可不搬（老路下画面对，只是新合成里的内容不在画幅内）
                        ent.ok = false;
                        if (grp.quiet !== true) {
                            pre_innerNote(out, qcT("父级「") + grp.name + qcT("」的变换没能搬进新合成（") +
                                qcT("在世界里的位置读不出来（相机 / 灯光之类的父级）") +
                                qcT("），新合成里的内容可能不在画幅内（父合成里的画面不受影响）"));
                        }
                        continue;
                    }
                    var built = pre_buildCarriers(comp, grp);
                    ent.inner = built.inner;
                    if (!built.ok) {
                        ent.ok = false; ent.inner = null;
                        if (built.inner != null) { pre_carrierDrop(built.inner); }
                        pre_innerNote(out, qcT("父级「") + grp.name + qcT("」的变换没能搬进新合成（") + built.why +
                            qcT("），新合成里的内容可能不在画幅内（父合成里的画面不受影响）"));
                        continue;
                    }
                    if (!pre_worldMatOk(built.inner, grp.mat)) {
                        ent.ok = false;
                        pre_carrierDrop(built.inner); ent.inner = null;
                        pre_innerNote(out, qcT("父级「") + grp.name + qcT("」的变换没能搬进新合成（") +
                            qcT("搬过来的变换与父级本身对不上") + qcT("），新合成里的内容可能不在画幅内（父合成里的画面不受影响）"));
                        continue;
                    }
                    for (j = 0; j < grp.idxs.length; j++) {
                        var rec = recs[grp.idxs[j]];
                        var cp = pre_findCopy(comp, copies[grp.idxs[j]]);
                        if (cp == null || rec.selfMat == null) {
                            ent.ok = false;
                            pre_innerNote(out, qcT("「") + rec.name + qcT("」在世界里的位置读不出来，新合成里的位置无法还原"));
                            continue;
                        }
                        var why2 = pre_parentKeepingLocal(cp, ent.inner, null);
                        if (why2 !== "" || !pre_worldMatOk(cp, rec.selfMat)) {
                            try { cp.parent = null; } catch (eRp) { }
                            ent.ok = false;
                            pre_innerNote(out, qcT("「") + rec.name + qcT("」没能挂到父级变换上（") +
                                ((why2 !== "") ? why2 : qcT("内容落点与打包前对不上")) + qcT("）"));
                            continue;
                        }
                        ent.list.push({ copy: cp, rec: rec });
                    }
                }

                // ② 有任何一处不成立 → 整批退回（绝不让一部分走载体、一部分走老路）
                var allOk = true;
                for (k = 0; k < entries.length; k++) { if (!entries[k].ok) { allOk = false; } }
                if (!allOk) {
                    for (k = 0; k < entries.length; k++) {
                        for (j = 0; j < entries[k].list.length; j++) {
                            try { entries[k].list[j].copy.parent = null; } catch (eU) { }
                        }
                        if (entries[k].inner != null) { pre_carrierDrop(entries[k].inner); }
                        if (!entries[k].ok) { res.fail++; }
                    }
                    if (res.fail === 0) { res.fail = 1; }
                    res.all = false; res.ok = 0; res.keep = 0; res.keepAnim = 0; res.keepHard = 0;
                    return res;
                }

                // ③ 全部成立：把父级变换**烘焙进副本**（载体就不必留在合成里）。
                // 两条烘焙路，外加一条「该留就留」：
                //   · 副本变换值是静态数值 → 宿主反算（恒等空层当桥，见 pre_bakeOffParent），任何 2D/3D 都对；
                //   · 副本带关键帧 / 表达式，而父级的世界变换只是**纯平移** → 把平移加到副本位置上
                //     （关键帧整体平移，插值不变，见 pre_bakeByOffset）；
                //   · 父级链本身带关键帧 / 表达式 → **不许烘焙**：父级的世界变换随时间变，
                //     烘焙只会把画面冻在打包那一刻；载体是照搬那一级那一级的变换，能跟随原动画。
                for (k = 0; k < entries.length; k++) {
                    var e2 = entries[k];
                    if (e2.list.length === 0) { pre_carrierDrop(e2.inner); continue; }
                    var preBake = [];
                    for (j = 0; j < e2.list.length; j++) { preBake.push(unpc_snapXform(e2.list[j].copy)); }
                    var baked = false;
                    if (e2.chainStatic !== true) {
                        res.keepAnim++;
                    } else {
                        var allStatic = true;
                        for (j = 0; j < e2.list.length; j++) {
                            if (!pre_canBakeOff(e2.list[j].copy)) { allStatic = false; break; }
                        }
                        baked = true;
                        for (j = 0; j < e2.list.length; j++) {
                            if (allStatic) {
                                if (!pre_bakeOffParent(comp, e2.list[j].copy, e2.list[j].rec.selfMat)) { baked = false; break; }
                            } else {
                                // 副本的变换值改不动（带关键帧 / 表达式）：先摘父级、再按差值把平移补进位置
                                try { e2.list[j].copy.parent = null; } catch (e1) { }
                                if (!pre_bakeByOffset(e2.list[j].copy, e2.grp.mat, e2.list[j].rec.selfMat)) { baked = false; break; }
                                if (!pre_worldMatOk(e2.list[j].copy, e2.list[j].rec.selfMat)) { baked = false; break; }
                            }
                        }
                    }
                    if (baked) {
                        pre_carrierDrop(e2.inner);   // 没有副本挂在上面了 → 载体撤掉
                        res.ok += e2.list.length;
                        continue;
                    }
                    // 没烘成（或本来就不该烘）→ 整组退回「挂在载体上」（内容仍在原位）：
                    // 每个副本先还原成烘焙前的本地值，再挂回去（不还原就是双重变换）
                    for (j = 0; j < e2.list.length; j++) {
                        try { e2.list[j].copy.parent = null; } catch (e0) { }
                        if (preBake[j] != null && preBake[j].length > 0) { unpc_restoreXform(e2.list[j].copy, preBake[j]); }
                        var why3 = pre_parentKeepingLocal(e2.list[j].copy, e2.inner, null);
                        if (why3 !== "" || !pre_worldMatOk(e2.list[j].copy, e2.list[j].rec.selfMat)) {
                            res.fail++;
                            pre_innerNote(out, qcT("「") + e2.list[j].rec.name + qcT("」没能在新合成里落回原位"));
                        }
                    }
                    res.keep++;
                    if (e2.chainStatic === true) { res.keepHard++; }
                    res.ok += e2.list.length;
                }
                return res;
            }

            // 打包前记录每个被选中图层的内部结构；返回与 layers 同序的 recs：
            //   { name, id, enabled, selfMat, hasParent, parentName, parentId, parentIdx, parentSnap,
            //     parent3D, parentMat, parentChain, matteType, matteName, matteId, matteIdx, matteEnabled }
            // parentIdx / matteIdx =「引用对象也在这批图层里」的下标（null = 不在这一批里，或本来就没有）
            // parentSnap = 父级变换快照：父级如果自己也被打成另一个包（逐个模式），就靠它把那一层
            // 变换搬到本预合成图层上（见 pre_finishPacks）。
            function pre_structure(layers, comp) {
                var recs = [];
                var i, j;
                for (i = 0; i < layers.length; i++) {
                    var L = layers[i];
                    var r = { name: pre_layerName(L), id: unpc_layerId(L), enabled: pre_snapEnabled(L),
                              selfMat: pre_worldMat(L),
                              hasParent: false, parentName: null, parentId: null, parentIdx: null,
                              parentSnap: null, parent3D: null, parentMat: null, parentChain: null,
                              matteType: null, matteName: null, matteId: null, matteIdx: null, matteEnabled: null };
                    try {
                        var par = L.parent;
                        if (par != null) {
                            r.hasParent = true;
                            r.parentName = pre_layerName(par);
                            r.parentId = unpc_layerId(par);
                            // 父级链（含直接父级那一级的本地变换）+ 父级**现在**的世界变换（搬完回读校验用）。
                            // 两者都必须在动手之前量：打包会把父级自己搬走 / 换成替身。
                            r.parentChain = pre_snapChain(par);
                            r.parentSnap = (r.parentChain.length > 0) ? r.parentChain[0].xform : pre_snapXformNames(par);
                            r.parentMat = pre_worldMat(par);
                            try { r.parent3D = (par.threeDLayer === true); } catch (e3d) { r.parent3D = null; }
                        }
                    } catch (e1) { r.hasParent = false; }
                    try {
                        if (L.hasTrackMatte) {
                            var mtv = L.trackMatteType;
                            if (mtv != null && mtv !== 0) { r.matteType = mtv; }   // 0 = 无遮罩（不该出现，防御）
                            var mt = unpc_matteRef(L, comp);
                            if (mt != null) {
                                r.matteName = pre_layerName(mt);
                                r.matteId = unpc_layerId(mt);
                                r.matteEnabled = pre_snapEnabled(mt);
                            }
                        }
                    } catch (e2) { }
                    recs.push(r);
                }
                // 「在不在这一批里」换算成下标：id 优先、退回名字（自己不算自己）
                for (i = 0; i < recs.length; i++) {
                    for (j = 0; j < recs.length; j++) {
                        if (i === j) { continue; }
                        if (recs[i].hasParent && recs[i].parentIdx == null &&
                            pre_sameLayer(recs[i].parentId, recs[i].parentName, recs[j].id, recs[j].name)) {
                            recs[i].parentIdx = j;
                        }
                        if (recs[i].matteType != null && recs[i].matteIdx == null &&
                            pre_sameLayer(recs[i].matteId, recs[i].matteName, recs[j].id, recs[j].name)) {
                            recs[i].matteIdx = j;
                        }
                    }
                }
                return recs;
            }

            // 副本记录：只记名字与 id，之后一律用 unpc_findLayer 现场重取（AE 的 Layer 引用不可长期持有）
            function pre_copyRec(layer) {
                return { name: pre_layerName(layer), id: unpc_layerId(layer) };
            }
            function pre_findCopy(comp, rec) {
                if (rec == null) { return null; }
                return unpc_findLayer(comp, rec.name, rec.id);
            }

            // 打包前定下「预合成图层要承接的外部轨道遮罩」：{ id, name, type, enabled }；null = 不承接。
            // 要解决的问题：选中的图层被外面某一层遮罩着（遮罩层没被一起选中），打包后
            // 新合成里引用不到它 —— 必须让**新建的预合成图层**承接这个遮罩，画面才不变。
            // 一层图层只能有一个遮罩层，所以只有「这一批图层全都被同一个外部遮罩层遮罩、类型也一致」
            // 时才承接；任一层没遮罩 / 遮罩层就在这批里（新合成内部重建，见 pre_rebuildInner）/
            // 类型不一致 → 不承接，那些副本上的悬空引用会被撤掉并如实汇报。
            function pre_mattePlan(recs) {
                var plan = null;
                for (var i = 0; i < recs.length; i++) {
                    if (recs[i].matteType == null) { return null; }
                    if (recs[i].matteIdx != null) { return null; }
                    if (recs[i].matteName == null || recs[i].matteName === "") { return null; }
                    if (plan == null) {
                        plan = { id: recs[i].matteId, name: recs[i].matteName,
                                 type: recs[i].matteType, enabled: recs[i].matteEnabled };
                        continue;
                    }
                    if (!pre_sameLayer(plan.id, plan.name, recs[i].matteId, recs[i].matteName)) { return null; }
                    if (plan.type !== recs[i].matteType) { return null; }
                }
                return plan;
            }

            // 给一层挂轨道遮罩：AE 23.0+（有 setTrackMatte）直接指定遮罩图层；旧版本只能按
            // 「遮罩层正好在正上方」生效，顺序不满足就如实返回原因。挂完把遮罩层的显示开关
            // 按打包前的状态还原（AE 会把成为遮罩层的那一层自动关掉）。
            // 返回 "" = 成功，否则是失败原因。
            function pre_bindMatte(layer, matteLayer, type, wantEnabled) {
                if (layer == null || matteLayer == null) { return qcT("找不到遮罩层"); }
                try {
                    if (typeof layer.setTrackMatte === "function") {
                        layer.setTrackMatte(matteLayer, type);
                    } else {
                        var di = 0, mi = 0;
                        try { di = layer.index; } catch (eDi) { }
                        try { mi = matteLayer.index; } catch (eMi) { }
                        if (mi !== di - 1) { return qcT("图层顺序不满足旧版 AE 的「遮罩层在正上方」"); }
                        layer.trackMatteType = type;
                    }
                } catch (e) { return e.toString(); }
                pre_restoreEnabled(matteLayer, wantEnabled);
                return "";
            }

            // 打包前定下「预合成图层要绑回去的外部父级」：{ id, name, snap, is3D }；返回 null 表示这次不绑。
            // 一层预合成只能有一个父级，所以只看**根图层**（父级不在这批图层里的那些）：
            // 根图层里只要有一个本来没父级，套上任何父级都会让那一层的位置翻倍 → 不绑；
            // 根图层的父级必须都是同一个、且读得到 id/名字，否则不冒险。
            // （父级本身也被一起打包的那些图层不在这里管 —— 它们在新合成内部重建，见 pre_rebuildInner。）
            // snap / is3D 是**打包前**那一刻父级的变换快照与 3D 标记：父级如果自己也被打成另一个包
            // （逐个模式），收尾时要把这一层变换搬到子预合成图层上（见 pre_finishPacks）。
            // 快照必须挂在**计划对象**上：收尾时只用得到这个计划，另开一个字段迟早会没人填 ——
            // 那时收尾读到 undefined，就会报「那一层的变换读不出来，画面可能位移」这种假警告。
            function pre_rebindPlan(recs) {
                var rec = null;
                for (var i = 0; i < recs.length; i++) {
                    if (recs[i].parentIdx != null) { continue; } // 父级也在这批里 → 新合成内部重建
                    if (!recs[i].hasParent) { return null; }     // 根图层本来就没有父级
                    if (recs[i].parentId == null && recs[i].parentName === "") { return null; } // 父级读不出来
                    if (rec == null) {
                        rec = { id: recs[i].parentId, name: recs[i].parentName,
                                snap: recs[i].parentSnap, is3D: recs[i].parent3D };
                        continue;
                    }
                    if (!pre_sameLayer(rec.id, rec.name, recs[i].parentId, recs[i].parentName)) { return null; }
                }
                return rec;
            }

            // 图层源坐标里的一点映射到合成坐标（AVLayer 才有；相机 / 灯光等取不到 → null）
            function pre_worldPoint(layer, pt) {
                try { var v = layer.sourcePointToComp(pt); return (v instanceof Array) ? v : null; } catch (e) { return null; }
            }

            // 图层的变换是不是「静态数值」（无关键帧 / 表达式 / 分离尺寸，且读得到）。
            // 只有静态时，「打包前在父合成里测的世界坐标」与「复制进新合成后测的世界坐标」才可比。
            function pre_isStaticXform(layer) {
                var tg = null;
                try { tg = layer.property("ADBE Transform Group"); } catch (e) { return false; }
                if (tg == null) { return false; }
                var names = unpc_xformNames();
                for (var i = 0; i < names.length; i++) {
                    var p = null;
                    try { p = tg.property(names[i]); } catch (e2) { p = null; }
                    if (p == null) { continue; }
                    try { if (p.dimensionsSeparated) { return false; } } catch (e3) { }
                    try { if (p.isTimeVarying) { return false; } } catch (e4) { return false; }
                    try { var dummy = p.value; } catch (e5) { return false; }
                }
                return true;
            }

            // 绑父级后的回读校验：图层内容原点应当仍在 wantWorld 处（不一致说明画面被推走了）。
            // 基准取不到（相机 / 灯光、带动画的锚点图层）时返回 true = 不阻拦。
            function pre_worldOk(layer, probe, wantWorld) {
                if (probe == null || wantWorld == null) { return true; }
                var got = pre_worldPoint(layer, probe);
                if (got == null) { return true; }
                return (Math.abs(got[0] - wantWorld[0]) <= 0.5 && Math.abs(got[1] - wantWorld[1]) <= 0.5);
            }

            // 撤掉刚挂上的父级并把变换值还原成「尝试之前」的样子（宁可不挂父级，也不让画面变）
            function pre_revertParent(layer, snap) {
                try { layer.parent = null; } catch (e) { }
                unpc_restoreXform(layer, snap);
            }

            // 挂父级但**不动本地变换值** —— 这才是「创建合成」要的语义。
            // 打包后，新合成里的副本带的是「相对父级」的本地变换值，缺的正是父级那一层变换；
            // 所以这里要「父级生效、本地值原样」，而不是「挂上去让画面别动」（后者是
            // 解除预合成重建内部父子链接时要的语义，见 unpc_parentWithJump）。
            // 做法：先快照本地变换值 → 设父级（宿主可能反算补偿，画面暂时不动）→ 把快照写回。
            // 若宿主不反算，写回的是同一批值，等于什么都没多做；两条路都得到「本地值原样 + 父级生效」。
            // snap 可由调用方传入（它已经有一份），传 null 就现场取。
            function pre_parentKeepingLocal(preLayer, parentLayer, snaps) {
                var snap = (snaps != null) ? snaps : unpc_snapXform(preLayer);
                if (snap == null || snap.length === 0) {
                    return qcT("读不到变换属性，无法在挂父级时保持本地变换值");
                }
                try { preLayer.parent = parentLayer; } catch (e1) { return qcT("挂父级失败：") + e1.toString(); }
                if (!pre_isParentedTo(preLayer, parentLayer)) { return qcT("挂父级未生效"); }
                unpc_restoreXform(preLayer, snap);
                return "";
            }

            // 把预合成图层挂回父级且**保持世界位置**（画面不动）：
            // 新合成里的内容已经落回原位时（外部父级变换搬进去了，见 pre_carriers）必须用这一条 ——
            // 父级那一层变换再叠加一次，画面就是翻倍位移。挂法 = setParentWithJump 语义
            // （只挂链接、宿主反算补偿），挂完回读世界坐标校验；不成立就撤掉父级、还原变换值并返回失败，
            // 由调用方如实汇报（此时预合成图层保持不挂，画面仍然是对的）。
            // 返回 { ok:true, mode:"keepWorld" } 或 { ok:false, error:"…" }
            function pre_bindParentKeepingWorld(preLayer, parentLayer, probe, wantWorld) {
                var snap = unpc_snapXform(preLayer);
                var mat = pre_worldMat(preLayer);
                var why = unpc_parentWithJump(preLayer, parentLayer);
                if (why !== "") {
                    pre_revertParent(preLayer, snap);
                    return { ok: false, error: why };
                }
                if (!pre_worldMatOk(preLayer, mat) || !pre_worldOk(preLayer, probe, wantWorld)) {
                    pre_revertParent(preLayer, snap);
                    return { ok: false, error: qcT("挂上父级后画面被推动") };
                }
                return { ok: true, mode: "keepWorld" };
            }

            // 把预合成图层挂回原父级且保证画面不动：
            // 返回 { ok:true, mode:"keepLocal"|"nojump" } 或 { ok:false, error:"…" }
            function pre_bindParent(preLayer, parentLayer, probe, wantWorld) {
                var snap = unpc_snapXform(preLayer); // 两次尝试都失败时把变换值原样还原

                // ① 正路：只挂链接、**不动本地变换值**。副本带的是本地值、缺父级那层变换，
                //    所以必须让父级生效 —— 旧版这一步用的是「画面别动」的绑法（setParentWithJump），
                //    净效果是把「缺了父级变换」的错位原样保住，父级的位移永远补不回来：
                //    图层挂有父级时创建预合成 → 画面位移，就是这么来的。
                var why = pre_parentKeepingLocal(preLayer, parentLayer, snap);
                if (why === "" && pre_worldOk(preLayer, probe, wantWorld)) {
                    return { ok: true, mode: "keepLocal" };
                }
                var firstErr = (why === "") ? qcT("挂上父级后画面偏移") : why;
                pre_revertParent(preLayer, snap);

                // ② 退路：宿主行为与预期不同（副本的变换值其实已经是世界值，例如回退复制的
                //    还原没成功）→ 这时要的才是「挂上去画面别动」那种绑法
                var why2 = unpc_parentWithJump(preLayer, parentLayer);
                if (why2 === "" && pre_worldOk(preLayer, probe, wantWorld)) {
                    return { ok: true, mode: "nojump" };
                }
                firstErr += qcT("；反算补偿方式也未能保持画面");
                pre_revertParent(preLayer, snap);
                return { ok: false, error: firstErr };
            }

            // 内部结构重建的失败原因（最多留 3 条，与父级重绑同一套克制做法）
            function pre_innerNote(out, msg) {
                if (out.innerErrs.length < 3) { out.innerErrs.push(msg); }
            }

            // 打包前自检：要打包的图层 ↔ 记录的那批，必须一一对上（名称 / id）。
            // 对不上只有一种原因：手里那份 Layer 引用在图层栈变动之后解析到了别的图层。
            // 那时记录里的父子级、遮罩、显示开关描述的根本不是这一层，画面必然错 —— 必须说出来。
            function pre_checkPackMatch(layers, recs, out) {
                if (layers == null || recs == null) { return; }
                for (var chk = 0; chk < layers.length && chk < recs.length; chk++) {
                    var rck = recs[chk];
                    if (rck == null || layers[chk] == null) { continue; }
                    if (!pre_sameLayer(unpc_layerId(layers[chk]), pre_layerName(layers[chk]), rck.id, rck.name)) {
                        out.mismatch++;
                        pre_innerNote(out, qcT("要打包的图层与记录对不上（记录「") + rck.name +
                            qcT("」实际「") + pre_layerName(layers[chk]) + qcT("」），请手动确认"));
                        return;
                    }
                }
            }

            // 在新合成里把**内部结构**照原样重建（必须在所有副本都复制完之后调用）：
            // ① 父子链接 —— 副本手里是「相对父级」的本地变换值，所以要的正是「父级生效、本地值原样」，
            //    与外部父级重绑同一个语义（pre_parentKeepingLocal）；
            // ② 轨道遮罩 —— AE 23.0+ 用 setTrackMatte() 精确指定遮罩图层（一份遮罩层可以给多层用，
            //    正好对上「A_1 与 B_1 的遮罩都指向 C_1」）；旧版本按「遮罩层正好在正上方」恢复，
            //    顺序不满足就如实报失败；遮罩层不在这次打包范围里时只能撤掉并汇报（新合成里引用不到它）；
            // ③ 显示开关 —— 按打包前的状态逐个还原（AE 成为遮罩层时会自动关掉显示）。
            // 返回 nothing；统计写进 out（pre_bindStat）。
            function pre_rebuildInner(comp, recs, copies, out, mplan) {
                var i;

                // ① 父子链接
                for (i = 0; i < recs.length; i++) {
                    if (recs[i].parentIdx == null) { continue; }
                    var child = pre_findCopy(comp, copies[i]);
                    var par = pre_findCopy(comp, copies[recs[i].parentIdx]);
                    if (child == null || par == null) {
                        out.linkFail++;
                        pre_innerNote(out, qcT("内部父子链接失败：找不到图层（子「") + recs[i].name +
                            qcT("」← 父「") + pre_recName(recs, recs[i].parentIdx) + qcT("」）"));
                        continue;
                    }
                    var why = pre_parentKeepingLocal(child, par, null);
                    if (why === "") {
                        out.linkOk++;
                    } else {
                        out.linkFail++;
                        pre_innerNote(out, qcT("内部父子链接失败：") + why + qcT("（子「") + recs[i].name +
                            qcT("」← 父「") + pre_recName(recs, recs[i].parentIdx) + qcT("」）"));
                    }
                }

                // ② 轨道遮罩
                var modern = false;
                try { modern = (typeof comp.layer(1).setTrackMatte === "function"); } catch (eM) { modern = false; }
                for (i = 0; i < recs.length; i++) {
                    if (recs[i].matteType == null) { continue; }
                    var dst = pre_findCopy(comp, copies[i]);
                    if (dst == null) { continue; }
                    if (recs[i].matteIdx == null) {
                        // 遮罩层不在这次打包的范围里（它留在父合成里）→ 新合成里引用不到它：
                        // 撤掉副本上那个悬空引用（留着它只会让画面按猜出来的遮罩走）。
                        // 这批图层被同一个外部遮罩层遮罩时（mplan != null），改由**预合成图层**承接它，
                        // 这里不算问题、也不汇报；否则如实汇报（画面确实与原样不同）。
                        if (modern) { try { dst.removeTrackMatte(); } catch (eRm) { } }
                        if (mplan == null) {
                            out.matteOut++;
                            pre_innerNote(out, qcT("「") + recs[i].name + qcT("」的轨道遮罩层「") + recs[i].matteName +
                                qcT("」不在这次打包的范围里，新合成里引用不到它，已撤掉该遮罩"));
                        }
                        continue;
                    }
                    var ml = pre_findCopy(comp, copies[recs[i].matteIdx]);
                    if (ml == null) {
                        out.matteFail++;
                        pre_innerNote(out, qcT("轨道遮罩未能重建：找不到遮罩图层「") + recs[i].matteName + qcT("」的副本"));
                        continue;
                    }
                    var okM = false;
                    var mErr = "";
                    try {
                        if (modern) {
                            dst.setTrackMatte(ml, recs[i].matteType);
                            okM = true;
                        } else {
                            // 旧版本没有 setTrackMatte：遮罩按「遮罩层正好在本图层正上方」生效
                            var di = 0, mi = 0;
                            try { di = dst.index; } catch (eDi) { }
                            try { mi = ml.index; } catch (eMi) { }
                            if (mi === di - 1) { dst.trackMatteType = recs[i].matteType; okM = true; }
                        }
                    } catch (eSt) { mErr = eSt.toString(); }
                    if (okM) {
                        out.matteOk++;
                    } else {
                        out.matteFail++;
                        pre_innerNote(out, qcT("轨道遮罩未能重建（") + recs[i].name +
                            qcT("：") + (mErr !== "" ? mErr : qcT("图层顺序不满足旧版 AE 的「遮罩层在正上方」")) + qcT("）"));
                    }
                }

                // ③ 显示开关：按打包前的状态还原（AE 会把成为遮罩层的图层的显示自动关掉）
                for (i = 0; i < recs.length; i++) {
                    if (pre_restoreEnabled(pre_findCopy(comp, copies[i]), recs[i].enabled)) { out.vis++; }
                }

                // ④ 外部父级的变换：父级不在这批图层里的那些，副本手里是「相对父级」的本地变换值，
                //    少了父级那一层变换 → 内容落在父级的相对坐标上（父级离得远时整层跑到画幅外，
                //    打开新合成什么都看不见）。把父级那一层变换（含父级自己的父级链）在新合成里用
                //    空层还原出来，把副本挂上去 → 内容落回原位（见 pre_carriers）。
                var carRes = null;
                try { carRes = pre_carriers(comp, recs, copies, out); } catch (eCar) { carRes = null; }
                if (carRes == null) {
                    out.carrierFail = (out.carrierFail || 0) + 1;
                    pre_innerNote(out, qcT("外部父级的变换搬进新合成时出错，新合成里的内容可能不在画幅内"));
                    return { carrierAll: false };
                }
                out.carrierOk = (out.carrierOk || 0) + carRes.ok;
                out.carrierKeep = (out.carrierKeep || 0) + carRes.keep;
                out.carrierKeepAnim = (out.carrierKeepAnim || 0) + carRes.keepAnim;
                out.carrierKeepHard = (out.carrierKeepHard || 0) + carRes.keepHard;
                out.carrierFail = (out.carrierFail || 0) + carRes.fail;
                return { carrierAll: carRes.all };
            }

            // 只按 id 现场定位图层（id 精确且唯一）。**故意不做名字兜底**：
            // 逐个模式跟随图层名时，「原图层」与顶掉它的「替身预合成图层」名字是一样的，
            // 按名字兜底会把替身当成原图层（替身是恒等变换，画面立刻位移）。
            // 取不到 id（很老的 AE）才退回名字查找。
            function pre_findById(comp, id, name, allowName) {
                if (id != null) {
                    for (var i = 1; i <= comp.numLayers; i++) {
                        var l = null;
                        try { l = comp.layer(i); } catch (e) { l = null; }
                        if (l == null) { continue; }
                        try { if (l.id === id) { return l; } } catch (e2) { }
                    }
                    return null;
                }
                return (allowName === true) ? unpc_findLayer(comp, name, null) : null;
            }

            // 哪个包把「这一层」打包走了（按名字 / id）→ 返回那个包（用它找替身预合成图层）
            function pre_packOwner(packs, name, id) {
                if (packs == null) { return null; }
                for (var i = 0; i < packs.length; i++) {
                    var rp = (packs[i] == null) ? null : packs[i].replaced;
                    if (rp == null) { continue; }
                    for (var j = 0; j < rp.length; j++) {
                        if (pre_sameLayer(id, name, rp[j].id, rp[j].name)) { return packs[i]; }
                    }
                }
                return null;
            }

            // 所有包都做完之后的收尾：**父级重绑**与**外部轨道遮罩承接**统一在这里做。
            // 为什么不放在各自的包里（packLayers 结束时立刻做）：逐个模式（每个选中图层一个包）下，
            // 某个包要挂的父级 / 要用的遮罩层，自己也可能被**另一个包**打包走了 —— 那时原图层已经不在，
            // 而替身（新预合成图层）是在别的包里刚建出来的。所以只有等所有包都做完才谈得上重接。
            // 重接规则（按记录时的名字 / id 现场重取，Layer 引用不可跨图层栈变动持有）：
            //   · 遮罩：原遮罩层还在 → 指向它；原遮罩层被别的包打包走了 → 指向它的**替身预合成图层**
            //     （替身的渲染内容仍在原坐标，遮罩在合成空间采样 → 完全等价）；
            //   · 父级：分两种情形，看**新合成里的内容有没有落回原位**（pk.carrierAll，见 pre_carriers）——
            //     ① 落回原位了（pk.carrierAll === true）：父级那一层变换已经在新合成里生效，
            //        预合成图层必须「保持世界位置」挂回父级（pre_bindParentKeepingWorld），
            //        否则那一层变换叠加两次、画面翻倍位移；
            //     ② 没搬成（老路）：副本手里是「相对父级」的本地变换值，得让父级变换真正作用到
            //        预合成图层上（pre_bindParent，带世界坐标回读校验）；原父级被别的包打包走了时，
            //        把打包前记下的**父级变换快照**搬到本预合成图层上，再挂到它的替身下面 ——
            //        替身自己已经继承了再上一层，多级链会自然复合。
            function pre_finishPacks(comp, packs) {
                if (packs == null) { return; }
                for (var i = 0; i < packs.length; i++) {
                    var pk = packs[i];
                    if (pk == null || pk.pre == null) { continue; }
                    var L = pre_findById(comp, pk.pre.id, pk.pre.name, true);
                    if (L == null) {
                        pre_bindStat.fail++;
                        if (pre_bindStat.errs.length < 3) {
                            pre_bindStat.errs.push(qcT("找不到刚创建的预合成图层「") + pk.pre.name + qcT("」"));
                        }
                        continue;
                    }

                    // ---- 父级 ----
                    if (pk.parent != null) {
                        // id 优先、且不做名字兜底：名字兜底会命中顶掉原父级的替身（见 pre_findById）
                        var par = pre_findById(comp, pk.parent.id, pk.parent.name, true);
                        // 代表原父级的那一层：原父级还在就是它；被别的包打包走了就是它的**替身预合成图层**
                        var owner = (par == null) ? pre_packOwner(packs, pk.parent.name, pk.parent.id) : null;
                        var rep = par;
                        if (rep == null && owner != null && owner.pre != null) {
                            rep = pre_findById(comp, owner.pre.id, owner.pre.name, true);
                        }
                        if (pk.carrierAll === true) {
                            // 新合成里的内容已经落回原位（外部父级那一层变换搬进去了，见 pre_carriers）→
                            // 预合成图层只能**保持世界位置**挂回父级：链接看得见、能跟着父级动，
                            // 但那一层变换绝不能再叠加一次（叠加就是翻倍位移、画面跑出画幅）。
                            if (rep == null) {
                                pre_bindStatAdd(false, qcT("找不到原父级「") + pk.parent.name + qcT("」"));
                            } else {
                                var rbw = pre_bindParentKeepingWorld(L, rep, pk.probe, pk.wantWorld);
                                pre_bindStatAdd(rbw.ok, rbw.error);
                            }
                        } else if (par != null) {
                            // 老路（父级变换没搬进新合成）：副本带的是「相对父级」的本地值，
                            // 得让父级那一层变换真正作用到预合成图层上，画面才回到打包前。
                            var rb = pre_bindParent(L, par, pk.probe, pk.wantWorld);
                            pre_bindStatAdd(rb.ok, rb.error);
                        } else if (owner == null) {
                            pre_bindStatAdd(false, qcT("找不到原父级「") + pk.parent.name + qcT("」"));
                        } else {
                            // 老路：原父级被**另一个包**打包走了，它的替身预合成图层在**老路**下是
                            // 「父级那一层变换的替身」（替身让父级变换生效），所以要把打包前记下的
                            // 父级变换搬到本预合成图层上、再挂到替身下面 ——
                            // 多级链会自然复合：替身自己已经继承了再上一层，本层再叠上直接父级那一层。
                            // （carrierAll 那条路不需要这些：内容已经在原位，替身是恒等变换。）
                            var snap = pk.parent.snap;
                            if (snap == null || snap.length === 0) {
                                // 变换读不出来就搬不过去 —— 画面会缺这一层，如实说
                                pre_bindStat.chainFail++;
                                pre_innerNote(pre_bindStat, qcT("父级「") + pk.parent.name +
                                    qcT("」已被打包，但那一层的变换读不出来，画面可能位移"));
                            } else {
                                if (pk.parent.is3D === true) { try { L.threeDLayer = true; } catch (e3d2) { } }
                                pre_restoreXformNames(L, snap);
                            }
                            var PY = (owner.pre != null) ? pre_findById(comp, owner.pre.id, owner.pre.name, true) : null;
                            if (PY != null) {
                                // 世界坐标基线是打包前量的，这里已经换了参照物 → 不做回读校验
                                var rb2 = pre_bindParent(L, PY, null, null);
                                pre_bindStatAdd(rb2.ok, rb2.error);
                            } else {
                                try { L.parent = null; } catch (eNP) { }
                                pre_bindStat.ok++;
                            }
                        }
                    }

                    // ---- 轨道遮罩（外部遮罩层由新建的预合成图层承接）----
                    if (pk.matte != null) {
                        var ml = pre_findById(comp, pk.matte.id, pk.matte.name, true);
                        if (ml == null) {
                            var owner2 = pre_packOwner(packs, pk.matte.name, pk.matte.id);
                            if (owner2 != null && owner2.pre != null) {
                                ml = pre_findById(comp, owner2.pre.id, owner2.pre.name, true);
                            }
                        }
                        if (ml == null) {
                            pre_bindStat.matteFail++;
                            pre_innerNote(pre_bindStat, qcT("轨道遮罩未能重建：找不到遮罩层「") + pk.matte.name +
                                qcT("」（原图层不在，也没找到它的替身）"));
                        } else {
                            var mErr = pre_bindMatte(L, ml, pk.matte.type, pk.matte.enabled);
                            if (mErr === "") {
                                pre_bindStat.matteOk++;
                            } else {
                                pre_bindStat.matteFail++;
                                pre_innerNote(pre_bindStat, qcT("轨道遮罩未能重建（") + pk.pre.name + qcT("：") + mErr + qcT("）"));
                            }
                        }
                    }
                }
            }

            // 被拒的复制有可能已经往目标合成里插了一半（AE 有时先插入、再修引用时才报错）——
            // 每次复制尝试失败后都把「多出来的那层」撤掉，免得回退成功后新合成里留下重复图层。
            // 这些多出来的层必然在本合成的最上方（复制是往最上层插的），且都是同一个源图层的副本，
            // 所以从 index 1 往下删是安全的；删到目标数量为止。
            function pre_trimExtraLayers(destComp, want) {
                var guard = 0;
                while (guard < 50) {
                    var n = 0;
                    try { n = destComp.numLayers; } catch (e) { return; }
                    if (n <= want) { return; }
                    try { destComp.layer(1).remove(); } catch (e2) { return; }
                    guard++;
                }
            }

            // 回退复制（摘过父级的那种）出来的副本，变换值里已经是「世界值」——
            // 这里把源图层的「相对父级」本地变换值搬回副本上（跨图层按属性名复制，含关键帧与表达式），
            // 让回退路径的产物与正常复制**完全一致**：新合成内部保持原样，父级链接也才能走
            // 「不改变换值」那条正路。返回是否搬过。
            function pre_restoreLocalXform(srcLayer, copyLayer, copyMode) {
                if (copyMode == null || copyMode.indexOf("detach") < 0) { return false; }
                try { unpc_copyTransform(srcLayer, copyLayer); return true; } catch (e) { return false; }
            }

            // 把一层复制进新合成。AE 在「撤销组打开」时会拒绝复制带父级 /
            // 链接表达式的图层，报错原文：「当“撤消组”处于打开状态时，无法复制含父表达式或
            // 链接表达式的图层。」—— 而「图层挂在空层下」正是本功能最常见的场景。
            // 三级策略（每级都比上一级多让一步，母图层最终都要与操作前完全一致）：
            // ① 直接复制：最常见、行为最可控，撤销组保持只有一个；
            // ② 失败 → 临时摘掉该图层的父级再复制：AE 的 parent 赋值会反算补偿，摘的瞬间
            // 画面不动；复制完立刻把父级挂回、变换值按快照还原（含关键帧 / 表达式）；
            // ③ 再失败 → 在 ② 的基础上把撤销组也临时关掉再复制（报错直指它），复制完立刻
            // 重新开一个同名撤销组，保证不出现悬空 / 少一层撤销的问题。
            // 注意 ②/③ 复制出来的副本，变换值里已经是「世界值」（摘父级时被反算补偿过），
            // 所以绑父级时要跳过「不改变换值」那条路（见 packLayers 的 anchorCopyMode）。
            // 返回 { ok, mode, err }；mode = "" / "detach" / "group" / "detach+group"（供结果汇报）。
            // mode 里带 "detach" 才表示「父级确实被摘掉过」→ 副本的变换值已被反算补偿成世界值。
            // undoTag：回退里重新打开撤销组时用的名字（与调用方开头那句 beginUndoGroup 一致）。
            function pre_copyIntoComp(destComp, layer, undoTag) {
                var n0 = 0;
                try { n0 = destComp.numLayers; } catch (e0) { n0 = 0; }

                var firstErr = "";
                try {
                    layer.copyToComp(destComp);
                    return { ok: true, mode: "", err: "" };
                } catch (e) {
                    firstErr = e.toString();
                    pre_trimExtraLayers(destComp, n0);
                }

                // 母图层现场快照：父级引用 + 变换值（图层栈在回退期间没被动过，引用仍可用）
                var snap = unpc_snapXform(layer);
                var parentRef = null;
                try { parentRef = layer.parent; } catch (e2) { parentRef = null; }

                var secondErr = "";
                var usedGroup = false;
                var detached = false; // 父级是否**真的**被摘掉了（锁定图层可能摘不掉）
                try {
                    if (parentRef != null) {
                        try { layer.parent = null; } catch (e3) { }
                        try { detached = (layer.parent == null); } catch (e4) { detached = false; }
                    }
                    try {
                        layer.copyToComp(destComp);
                    } catch (e5) {
                        secondErr = e5.toString();
                        pre_trimExtraLayers(destComp, n0);
                        var closed = false;
                        try { app.endUndoGroup(); closed = true; } catch (e6) { }
                        usedGroup = closed;
                        try {
                            layer.copyToComp(destComp);
                            secondErr = "";
                        } catch (e7) {
                            secondErr = e7.toString();
                            pre_trimExtraLayers(destComp, n0);
                        } finally {
                            if (closed) { try { app.beginUndoGroup(undoTag); } catch (e8) { } }
                        }
                    }
                } finally {
                    // 还原母图层：父级挂回 + 变换值还原（顺序不能反：先挂父级再还原值）
                    if (parentRef != null) { try { layer.parent = parentRef; } catch (e9) { } }
                    unpc_restoreXform(layer, snap);
                }
                if (secondErr === "") {
                    // mode 里带 "detach" 才表示「副本的变换值已被反算补偿成世界值」（调用方据此选挂父级的方式：
                    // 带 detach → 只能靠宿主反算补偿挂；不带 → 保留的是相对父级的本地值，走不改变换值那条路）
                    var mode = "";
                    if (detached && usedGroup) { mode = "detach+group"; }
                    else if (detached) { mode = "detach"; }
                    else if (usedGroup) { mode = "group"; }
                    return { ok: true, mode: mode, err: "" };
                }
                return { ok: false, mode: "", err: firstErr + qcT("；回退复制也失败：") + secondErr };
            }

            // packInfo：可选（调用方给的话）——把「这个包要绑回的外部父级 / 要承接的外部遮罩 /
            // 校验基准 / 新建出来的预合成图层 / 这个包吃掉了哪些原图层」记进去，交给
            // pre_finishPacks 在所有包都做完之后统一收尾（见那边的说明）。
            function packLayers(comp, layers, name, trimSpan, packInfo) {
                var span = getSpan(layers);
                var pa = comp.pixelAspect;
                if (isNaN(pa) || pa <= 0) pa = 1;

                // 打包前最后一道自检：真正要打包的图层必须与记录的那批一致。
                // AE 的 Layer 引用不能跨图层栈变动持有（见 bpc_doPreComp 里 targetRecs 的说明）——
                // 一旦手里那份引用解析到了别的图层，记录里的父子级 / 遮罩就描述的不是这一层，
                // 结果会「链接都挂上了、画面却是错的」。对不上就如实汇报，不静默出错画面。
                pre_checkPackMatch(layers, (packInfo == null) ? null : packInfo.recs, pre_bindStat);

                // 打包前记下要绑回去的父级 + 校验基准（图层栈一变就取不到了）
                var anchor = layers[0];
                // 打包前的内部结构（父子链接 / 轨道遮罩 / 显示开关）——必须在这批图层还在原处时读。
                // 调用方在动手之前一次性记好整批时优先用它（逐个模式下每个图层一个包，先记才不会互相打断）。
                var inner = (packInfo != null && packInfo.recs != null && packInfo.recs.length === layers.length)
                    ? packInfo.recs : pre_structure(layers, comp);
                var plan = pre_rebindPlan(inner);
                var mplan = pre_mattePlan(inner);
                var wantWorld = (plan != null && pre_isStaticXform(anchor)) ? pre_worldPoint(anchor, [0, 0]) : null;

                var compDur = trimSpan ? span.duration : comp.duration;
                var newComp = app.project.items.addComp(name, comp.width, comp.height, pa, compDur, comp.frameRate);

                var copies = [];
                for (var i = layers.length - 1; i >= 0; i--) {
                    var cp = pre_copyIntoComp(newComp, layers[i], "QuickComp");
                    if (!cp.ok) { throw new Error(cp.err); }
                    if (cp.mode !== "") { pre_bindStat.fallback++; }
                    // 回退复制出来的副本值是世界值：把源图层的「相对父级」本地变换值搬回来，
                    // 让新合成内部与正常复制完全一致（也才能走「不改变换值」那条路绑父级）
                    pre_restoreLocalXform(layers[i], newComp.layer(1), cp.mode);
                    // startTime 是位置挪移属性（可以负值），In/Out 是裁切属性，
                    // 因此平移用 startTime，跨度计算用 In/Out（见 getSpan）
                    if (trimSpan) newComp.layer(1).startTime -= span.start;
                    copies[i] = pre_copyRec(newComp.layer(1));
                }

                // 新合成内部的父子链接 / 轨道遮罩 / 显示开关照原样重建（必须在所有副本都齐了之后；
                // 也要在量 innerPoint 之前 —— 锚点副本的世界坐标得带上它自己的父级链）。
                // mplan != null 时副本上那个「指向外面遮罩层」的悬空引用由预合成图层承接，不算问题。
                var innerRes = pre_rebuildInner(newComp, inner, copies, pre_bindStat, mplan);

                // 打包后：锚点图层的副本（复制顺序决定它恒在新合成最上层）在新合成里的内容原点，
                // 绑父级后靠它回读世界坐标做校验
                var innerPoint = (wantWorld == null) ? null : pre_worldPoint(newComp.layer(1), [0, 0]);

                var preLayer = comp.layers.add(newComp);
                // 用 startTime 放置（对预合成图层有效），使头部保持原位：
                // 如原图层 2s-4s，预合成仍在 2s-4s，而不是被移到 0 处
                preLayer.startTime = trimSpan ? span.start : 0;
                preLayer.moveBefore(anchor);
                var preRec = pre_copyRec(preLayer);   // 先记下来：下面的增删会让旧引用不可信
                for (var i = layers.length - 1; i >= 0; i--) {
                    layers[i].remove();
                }

                // 父级重绑 / 外部遮罩承接都交给调用方在所有包做完后统一收尾（pre_finishPacks）：
                // 逐个模式下，这个包要挂的父级 / 要用的遮罩层可能自己也在别的包里 —— 那时原图层
                // 已经不在，得改成指向它的替身预合成图层，只有等所有包都做完才谈得上重接。
                if (packInfo != null) {
                    packInfo.parent = plan;
                    packInfo.matte = mplan;
                    packInfo.probe = innerPoint;
                    packInfo.wantWorld = wantWorld;
                    packInfo.pre = preRec;
                    // 这批量图层的「外部父级变换」是不是都搬进新合成里了（见 pre_carriers）：
                    // 搬成了 → 新合成里的内容已在原位，预合成图层要用「保持世界位置」的方式挂回父级；
                    // 没搬成 → 内容还在父级相对坐标上，只能照旧让父级变换作用到预合成图层上（老路）。
                    packInfo.carrierAll = (innerRes == null) ? null : (innerRes.carrierAll === true);
                    packInfo.replaced = [];
                    for (var q = 0; q < inner.length; q++) {
                        packInfo.replaced.push({ name: inner[q].name, id: inner[q].id });
                    }
                }
                return preLayer;
            }

            // -------------------- 对话框类 --------------------
            // 进度窗，刻意保持最小：进裁剪 → 建窗显示进度；跑完 → 销毁窗口。就这两件事。
            // 两个绕不开的宿主事实，各用一小段处理：
            // ① 宿主在同步脚本里不处理消息：脚本执行期间发起的 hide/close 会被丢掉（ScriptUI 报成功
            //    而 OS 窗口还在）—— 所以 close() 先做一遍「让窗口从屏幕上消失」（三步：hide +
            //    置不可见 + 挪出屏幕，总有一生效），真正的销毁交给 app.scheduleTask 在**宿主空闲后
            //    做一次**（500ms 后执行、只此一次，做完自删）。空闲上下文里的窗口操作才可靠
            //    （「选项」窗口的关闭按钮就在那个上下文里长期正常）。
            // ② 宿主不派发鼠标点击：「取消」按钮点了没反应 —— 所以不放假按钮，长扫描的取消通道是
            //    cancelled() 每批帧之间主动读键态（Ctrl/Cmd+Shift），窗口上把这句话写在明面上。
            // 窗口建不起来就静默降级（这次没有进度显示，业务照常跑），不抛异常。

            var QC_PROG_HOLD_MS = 200;  // 完成后停留多久让用户看见 100%（此刻操作已做完，停主线程无副作用）
            // 取消手势：Ctrl+Shift（Windows）/ Cmd+Shift（macOS），窗口上会写出来
            var QC_PROG_CHORD = "Ctrl+Shift";
            try { if ($.os != null && String($.os).indexOf("Mac") >= 0) { QC_PROG_CHORD = "Cmd+Shift"; } } catch (eCh0) { }
            var QC_PROG_HINT = qcT("按住 ") + QC_PROG_CHORD + qcT(" 取消");

            // 键态查询与事件系统无关：脚本同步跑着也读得到，长扫描里唯一可用的输入通道
            function qc_chordHeld() {
                try {
                    var ks = ScriptUI.environment.keyboardState;
                    if (ks == null) { return false; }
                    return ((ks.ctrlKey === true || ks.metaKey === true) && ks.shiftKey === true);
                } catch (eKS) { return false; }
            }

            // 上一轮残留的窗口（脚本被 Esc 中止 / 收尾没走到时留下的）：先关掉再建新的
            var qc_progLastWin = null;
            function qc_progCloseStale() {
                var w = qc_progLastWin;
                qc_progLastWin = null;
                if (w == null) { return false; }
                qc_progHideNow(w);
                try { w.close(); } catch (eC) { }
                return true;
            }

            // 让窗口从屏幕上消失：三步全做，不看回读值（visible 会说谎），总有一生效
            function qc_progHideNow(win) {
                try { win.hide(); } catch (eH) { }
                try { win.visible = false; } catch (eV) { }
                try { win.location = [-32000, -32000]; } catch (eL) { }
            }

            // 三个 null 安全入口 —— qc_progUpdate / qc_progSetTitle / qc_progCancelled ——
            // 声明在 BPC_Main 作用域（见那边的注释）：tcd_* 那一层也要调得到，写在这里
            // 它们看不见，调用会变成运行时 ReferenceError。

            function ProgressDlg() {
                this.windowRef = null; // 关掉之后为 null
                this.cancel = false;   // 用户已请求取消
                this.cur = 0;
                this.max = 1000;
            }

            // 窗口逐个控件构造，不用 ScriptUI 资源串：资源串解析报错连行号都不给，
            // 逐个 add 的写法出错能定位到行。
            // 窗口里只有三行：状态行（第几帧 / 正在做什么）、取消提示、进度条 —— 不再有标题行，
            // 标题信息（哪个动作）由状态行自己说，省得窗口又宽又空。
            ProgressDlg.prototype.create = function (max) {
                qc_progCloseStale();
                this.cancel = false;
                this.cur = 0;
                this.max = (typeof max === "number" && isFinite(max) && max > 0) ? max : 1000;
                var win = null;
                try {
                    win = new Window("palette", tcd_scriptName + " " + qcT("进度"), undefined, { closeButton: true });
                    var g = win.add("group");
                    g.orientation = "column";
                    g.alignChildren = ["fill", "top"];
                    g.margins = 6;   // 留白压到最小：窗口只装两行内容，别上下空一大截
                    g.spacing = 4;
                    // 第一行：左边状态（第 x/y 帧）、右边取消提示 —— 同一行，不占两行高度
                    var row = g.add("group");
                    row.orientation = "row";
                    row.alignChildren = ["fill", "center"];
                    row.spacing = 16;
                    g.statusTxt = row.add("statictext", undefined, "");
                    g.statusTxt.alignment = ["fill", "center"];
                    g.hintTxt = row.add("statictext", undefined, QC_PROG_HINT);
                    g.hintTxt.alignment = ["right", "center"];
                    // 第二行：进度条（跟着上面那行的宽度撑满）
                    g.progBar = g.add("progressbar", undefined, 0, this.max);
                    g.progBar.preferredSize = [320, 14];
                    g.progBar.alignment = ["fill", "center"];
                    g.progBar.maxvalue = this.max;
                    win.grp = g; // 既有代码与测试都按 win.grp.<名字> 这套路径访问
                    var dlg = this;
                    // ×：登记取消（回调里绝不销毁）
                    win.onClose = function () { try { dlg.requestCancel(); } catch (eOC) { } };
                    win.layout.layout(true);
                    win.center();
                    win.show();
                    this.windowRef = win;
                    qc_progLastWin = win; // 记下来：下一次建窗前（或动作开工前）先把它关掉
                    win.update(); // 同步循环里宿主不会自己重绘，先刷一次让窗口立刻上屏
                    return this;
                } catch (eCreate) {
                    try { if (win != null) { qc_progHideNow(win); win.close(); } } catch (eCl) { }
                    this.windowRef = null;
                    return null;
                }
            }

            ProgressDlg.prototype.requestCancel = function () {
                if (this.windowRef == null) { return; } // 迟到的点击：不再置标志去干扰下一次操作
                this.cancel = true;
                qc_progHideNow(this.windowRef); // 先让窗口从屏幕上消失
                try { $.global.__qcProgAbortWant = 1; } catch (eW) { }
            }

            ProgressDlg.prototype.cancelled = function () {
                if (this.cancel === true) { return true; }
                if (this.windowRef != null && qc_chordHeld() === true) { this.requestCancel(); return true; }
                return false;
            }

            // 窗口没有单独的标题行：setTitle 就写状态行（复制动作用它标注当前在做什么）
            ProgressDlg.prototype.setTitle = function (titleTxt) {
                if (this.windowRef == null) { return; }
                this.paint(titleTxt);
            }

            // 进度值只记在自己身上：窗口关掉之后这些调用仍要能安全进门
            ProgressDlg.prototype.setFraction = function (f, statusTxt) {
                var v = Number(f);
                if (!isFinite(v) || v < 0) { v = 0; }
                if (v > 1) { v = 1; }
                this.cur = Math.round(v * this.max);
                this.paint(statusTxt);
            }

            ProgressDlg.prototype.update = function (increment, statusTxt) {
                var inc = (typeof increment === "number" && isFinite(increment)) ? increment : 0;
                this.cur = this.cur + inc;
                if (this.cur > this.max) { this.cur = this.max; }
                if (this.cur < 0) { this.cur = 0; }
                this.paint(statusTxt);
            }

            // 把当前值 / 文案写进控件并**立刻**上屏 —— 宿主在同步脚本里不会自己重绘，
            // 必须显式调 win.update()；进度文案（第几帧 / 共几帧）就是靠它每批都可见
            ProgressDlg.prototype.paint = function (statusTxt) {
                if (this.windowRef == null) { return; }
                try {
                    if (statusTxt != null) { this.windowRef.grp.statusTxt.text = statusTxt; }
                    this.windowRef.grp.progBar.value = this.cur;
                    this.windowRef.update();
                } catch (e) { }
            }

            // 收窗：先让窗口从屏幕上消失，销毁交给宿主空闲后**做一次** —— 见类注释 ①。
            // 幂等：已经关过就直接返回。
            ProgressDlg.prototype.close = function () {
                var win = this.windowRef;
                if (win == null) { return; }
                this.windowRef = null;
                qc_progLastWin = win;
                qc_progHideNow(win);
                var ok = false;
                try {
                    ok = qc_setGlobal("__qcProgDestroy", function () {
                        qc_progHideNow(win); // 宿主空闲后的这一遍才真正生效
                        try { win.close(); } catch (e1) { }
                        try { delete $.global.__qcProgDestroy; } catch (e2) { }
                    });
                } catch (eG) { ok = false; }
                if (ok) {
                    try {
                        app.scheduleTask("try{if(typeof __qcProgDestroy==='function'){__qcProgDestroy();}}catch(e){}", 500, false);
                        return;
                    } catch (eS) { }
                }
                try { win.close(); } catch (e3) { }
            }

            // 完成：拉满 100% → 停留一下让用户看见 → 销毁窗口
            ProgressDlg.prototype.finish = function (statusTxt, holdMs) {
                if (this.windowRef == null) { return; }
                this.cur = this.max;
                this.paint((statusTxt != null && statusTxt !== "") ? statusTxt : qcT("完成"));
                var ms = (typeof holdMs === "number" && isFinite(holdMs)) ? holdMs : QC_PROG_HOLD_MS;
                if (ms > 0) { try { $.sleep(ms); } catch (eSlp) { } }
                this.close();
            }

            // 取消 / 失败：立刻收窗（没完成就不该显示 100%）
            ProgressDlg.prototype.abort = function (statusTxt) {
                if (this.windowRef == null) { return; }
                if (statusTxt != null) { this.paint(statusTxt); }
                this.close();
            }

            function ExpErrWindow() {
                this.windowRef = null;
            }

            ExpErrWindow.prototype.run = function (expErrors) {
                var win = new Window("palette", tcd_scriptName + " - " + qcT("表达式错误"), [100, 0, 600, 640]);
                this.windowRef = win;
                win.btnPanel = win.add("group", [10, 10, 600, 600]);
                win.btnPanel.text = win.btnPanel.add("statictext", [10, 10, 400, 25], qcT("复制完成，但有 ") + expErrors.length + qcT(" 个表达式错误："));
                win.btnPanel.warnBtn = win.btnPanel.add("edittext", [10, 40, 470, 540], expErrors.join("\n\n"), { multiline: true });
                win.btnPanel.aesBtn = win.btnPanel.add("button", [330, 550, 470, 580], qcT("确定"));
                win.btnPanel.aesBtn.onClick = function () {
                    win.close();
                };
                win.center();
                win.show();
                return true;
            }

            // 原来是 openURL(url)，只被帮助窗口里那个外链按钮调用；按钮已删除，
            // 它就没有调用方了，故删除（顺带去掉一处启动已退役的 IE 的写法）。

            // ---------------- 初始布局 ----------------
            myPal.layout.layout(true);
            myPal.layout.resize();
            // 第一次就按当前排版定下最小高度（qc_applyMainLayout 里做；force=true 保证首帧必走）
            qc_applyMainLayout(true);

            // 浮动窗口的最小尺寸 = [竖排能放下的宽度, 当前排版量出来的内容高度]：
            // 宽度只保到「一列按钮还摆得开」，不能被自然宽度卡住（卡住就窄不到换排版）；
            // 高度按内容给（见 qc_applyMainLayout）——用户能把下方空白一路压到内容为止。
            // 停靠面板由 AE 管尺寸（面板对象不支持最小尺寸），靠竖排自适应兜住。

            // 拖动过程中只做轻量 resize；拖完再决定是否换排版（见 qc_applyMainLayout 注释）
            myPal.onResizing = function () {
                try { this.layout.resize(); } catch (eRz) { }
            }
            myPal.onResize = function () {
                qc_applyMainLayout(false);
            }
        }
        return myPal;
    }

    // -- 入口 --
    var BPC_PALETTE = buildUI(thisObj);
    if (parseFloat(app.version) < 8) {
        alert(qcT("此脚本需要 Adobe After Effects CS3 或更高版本。"), tcd_scriptName);
    } else {
        // 独立窗口模式时才 show()；停靠面板模式由 AE 管理显示
        if (BPC_PALETTE != null && !(thisObj instanceof Panel)) { BPC_PALETTE.show(); }
    }
}

BPC_Main(this);
