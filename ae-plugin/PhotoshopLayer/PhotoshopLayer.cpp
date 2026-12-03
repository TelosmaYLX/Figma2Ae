#include "AEConfig.h"
#include "AE_GeneralPlug.h"
#include "SoSharedLibDefs.h"
#include <windows.h>
#include <string>

namespace {
SPBasicSuite* basic = nullptr;
AEGP_PluginID pluginId = 0;

template<class T> class Suite {
    const char* name;
    int version;
    const void* value = nullptr;
public:
    Suite(const char* name, int version) : name(name), version(version) {
        basic->AcquireSuite(name, version, &value);
    }
    ~Suite() { if (value) basic->ReleaseSuite(name, version); }
    const T* operator->() const { return static_cast<const T*>(value); }
    explicit operator bool() const { return value != nullptr; }
};

// The temporary layered import supplies AE's exact layer key, including the
// fallback name and the layer/document bounds interpretation.
A_Err replaceSource(const wchar_t* path, A_long itemId, A_long psdId, A_long index) {
    Suite<AEGP_ProjSuite6> projects(kAEGPProjSuite, kAEGPProjSuiteVersion6);
    Suite<AEGP_ItemSuite9> items(kAEGPItemSuite, kAEGPItemSuiteVersion9);
    Suite<AEGP_FootageSuite5> footage(kAEGPFootageSuite, kAEGPFootageSuiteVersion5);
    if (!projects || !items || !footage) return A_Err_GENERIC;
    AEGP_ProjectH project = nullptr;
    AEGP_ItemH item = nullptr;
    A_Err err = projects->AEGP_GetProjectByIndex(0, &project);
    if (!err) err = items->AEGP_GetFirstProjItem(project, &item);
    while (!err && item) {
        A_long id = 0;
        err = items->AEGP_GetItemID(item, &id);
        if (err || id == itemId) break;
        AEGP_ItemH next = nullptr;
        err = items->AEGP_GetNextProjItem(project, item, &next);
        item = next;
    }
    if (err || !item) return A_Err_PARAMETER;
    AEGP_FootageH current = nullptr;
    AEGP_FootageLayerKey key{};
    err = footage->AEGP_GetMainFootageFromItem(item, &current);
    if (!err) err = footage->AEGP_GetFootageLayerKey(current, &key);
    if (err || key.layer_idL != psdId || key.layer_indexL < 0) return A_Err_PARAMETER;
    AEGP_FootageInterp interpretation{};
    err = footage->AEGP_GetFootageInterpretation(item, FALSE, &interpretation);
    if (err) return err;
    key.layer_indexL = index;
    AEGP_FootageH linked = nullptr;
    err = footage->AEGP_NewFootage(pluginId, reinterpret_cast<const A_UTF16Char*>(path), &key,
        nullptr, AEGP_InterpretationStyle_NO_DIALOG_NO_GUESS, nullptr, &linked);
    if (err) return err;
    AEGP_FootageLayerKey originalKey{};
    err = footage->AEGP_GetFootageLayerKey(linked, &originalKey);
    if (!err && (originalKey.layer_idL != psdId || originalKey.layer_indexL != index ||
                 originalKey.layer_draw_style != key.layer_draw_style)) err = A_Err_PARAMETER;
    if (!err) err = footage->AEGP_ReplaceItemMainFootage(linked, item);
    if (err) {
        footage->AEGP_DisposeFootage(linked);
        return err;
    }
    return footage->AEGP_SetFootageInterpretation(item, FALSE, &interpretation);
}
}

#define EXPORT extern "C" __declspec(dllexport)

EXPORT A_Err EntryPointFunc(SPBasicSuite* host, A_long, A_long, AEGP_PluginID id, AEGP_GlobalRefcon*) {
    basic = host;
    pluginId = id;
    return A_Err_NONE;
}

EXPORT char* ESInitialize(TaggedData*, long) {
    static char functions[] = "available,relink_sddd";
    return functions;
}
EXPORT long ESGetVersion() { return 1; }
EXPORT void ESTerminate() {}
EXPORT void ESFreeMem(void*) {} // These functions only return booleans.

EXPORT long available(TaggedData*, long, TaggedData* result) {
    result->type = kTypeBool;
    result->data.intval = 0;
    if (basic) {
        Suite<AEGP_ProjSuite6> projects(kAEGPProjSuite, kAEGPProjSuiteVersion6);
        Suite<AEGP_ItemSuite9> items(kAEGPItemSuite, kAEGPItemSuiteVersion9);
        Suite<AEGP_FootageSuite5> footage(kAEGPFootageSuite, kAEGPFootageSuiteVersion5);
        result->data.intval = projects && items && footage;
    }
    return kESErrOK;
}

EXPORT long relink(TaggedData* args, long count, TaggedData* result) {
    if (!basic || count != 4 || args[0].type != kTypeString || args[1].type != kTypeInteger ||
        args[2].type != kTypeInteger || args[3].type != kTypeInteger) return kESErrBadArgumentList;
    result->type = kTypeBool;
    result->data.intval = 0;
    try {
        const char* utf8 = args[0].data.string;
        const int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8, -1, nullptr, 0);
        if (!size) return kESErrBadArgumentList;
        std::wstring path(size, L'\0');
        MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8, -1, path.data(), size);
        result->data.intval = !replaceSource(path.c_str(), args[1].data.intval, args[2].data.intval, args[3].data.intval);
        return kESErrOK;
    } catch (...) { return kESErrException; }
}
