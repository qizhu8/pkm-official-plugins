// The door to the graphics driver. Vulkan's loader belongs to the driver and is opened when the program runs, so a computer
// without one gets an empty list of cards and not a program that does not start. And what the driver compiled for this card
// is kept in one file: the first start takes ten seconds, the later ones do not.
#include "loader.h"

#include <vulkan/vulkan.h>

#include <cstdio>
#include <filesystem>
#include <mutex>
#include <vector>
#ifdef _WIN32
#include <windows.h>
#else
#include <dlfcn.h>
#endif

static PFN_vkGetInstanceProcAddr real_instance;
static PFN_vkGetDeviceProcAddr real_device;
static PFN_vkCreateComputePipelines real_create;
static std::filesystem::path file;
/// Any path, also with letters that the computer's old code page does not have.
static FILE * open(const std::filesystem::path & p, bool write) {
#ifdef _WIN32
    return _wfopen(p.c_str(), write ? L"wb" : L"rb");
#else
    return std::fopen(p.c_str(), write ? "wb" : "rb");
#endif
}
static std::mutex lock;
static VkDevice device;
static VkPipelineCache cache;
static bool changed;

bool vulkan_there() {
    static const bool there = [] {
#ifdef _WIN32
        if (HMODULE lib = LoadLibraryExA("vulkan-1.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32)) real_instance = reinterpret_cast<PFN_vkGetInstanceProcAddr>(reinterpret_cast<void *>(GetProcAddress(lib, "vkGetInstanceProcAddr")));
#else
        if (void * lib = dlopen("libvulkan.so.1", RTLD_NOW | RTLD_LOCAL)) real_instance = reinterpret_cast<PFN_vkGetInstanceProcAddr>(dlsym(lib, "vkGetInstanceProcAddr"));
#endif
        return real_instance != nullptr;
    }();
    return there;
}
void keep_compiled(const std::string & path) { file = std::filesystem::u8path(path); }

static VKAPI_ATTR VkResult VKAPI_CALL create(VkDevice d, VkPipelineCache given, uint32_t n, const VkComputePipelineCreateInfo * info, const VkAllocationCallbacks * a, VkPipeline * out) {
    if (!given && !file.empty()) {
        std::lock_guard<std::mutex> g(lock);
        if (!cache) {
            std::vector<char> data;
            if (FILE * f = open(file, false)) { char b[65536]; size_t k; while ((k = std::fread(b, 1, sizeof b, f))) data.insert(data.end(), b, b + k); std::fclose(f); }
            VkPipelineCacheCreateInfo i{}; i.sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO; i.initialDataSize = data.size(); i.pInitialData = data.data();
            const auto make = reinterpret_cast<PFN_vkCreatePipelineCache>(real_device(d, "vkCreatePipelineCache"));
            // The driver checks that the file is its own, for this card and this version; anything else counts as empty.
            if (make && make(d, &i, nullptr, &cache) == VK_SUCCESS) device = d;
        }
        if (d == device) { given = cache; changed = true; }
    }
    return real_create(d, given, n, info, a, out);
}
void save_compiled() {
    std::lock_guard<std::mutex> g(lock);
    if (!changed || !cache) return;
    changed = false;
    const auto get = reinterpret_cast<PFN_vkGetPipelineCacheData>(real_device(device, "vkGetPipelineCacheData"));
    size_t n = 0;
    if (!get || get(device, cache, &n, nullptr) != VK_SUCCESS || !n) return;
    std::vector<char> data(n);
    if (get(device, cache, &n, data.data()) != VK_SUCCESS) return;
    std::error_code e;
    std::filesystem::create_directories(file.parent_path(), e);
    auto part = file; part += ".new";
    FILE * f = open(part, true);
    if (!f) return;
    const bool whole = std::fwrite(data.data(), 1, n, f) == n;
    if (std::fclose(f) == 0 && whole) std::filesystem::rename(part, file, e); else std::filesystem::remove(part, e);
}

static VKAPI_ATTR PFN_vkVoidFunction VKAPI_CALL of_device(VkDevice d, const char * name) {
    const PFN_vkVoidFunction f = real_device(d, name);
    if (std::string(name) != "vkCreateComputePipelines" || !f) return f;
    real_create = reinterpret_cast<PFN_vkCreateComputePipelines>(f);
    return reinterpret_cast<PFN_vkVoidFunction>(create);
}
// The three names ggml links to; everything else it asks for by name.
static VkInstance instance;
extern "C" {
VKAPI_ATTR PFN_vkVoidFunction VKAPI_CALL vkGetInstanceProcAddr(VkInstance i, const char * name) {
    if (!vulkan_there()) return nullptr;
    if (i) instance = i;
    const PFN_vkVoidFunction f = real_instance(i, name);
    if (!f) return f;
    if (std::string(name) == "vkGetDeviceProcAddr") { real_device = reinterpret_cast<PFN_vkGetDeviceProcAddr>(f); return reinterpret_cast<PFN_vkVoidFunction>(of_device); }
    if (std::string(name) == "vkCreateComputePipelines") { real_create = reinterpret_cast<PFN_vkCreateComputePipelines>(f); return reinterpret_cast<PFN_vkVoidFunction>(create); }
    return f;
}
#ifdef PKM_WRITER
// llama.cpp's newer ggml links to this one too.
VKAPI_ATTR PFN_vkVoidFunction VKAPI_CALL vkGetDeviceProcAddr(VkDevice d, const char * name) {
    if (!real_device) vkGetInstanceProcAddr(instance, "vkGetDeviceProcAddr");
    return of_device(d, name);
}
#endif
VKAPI_ATTR void VKAPI_CALL vkGetPhysicalDeviceFeatures2(VkPhysicalDevice d, VkPhysicalDeviceFeatures2 * f) { reinterpret_cast<PFN_vkGetPhysicalDeviceFeatures2>(real_instance(instance, "vkGetPhysicalDeviceFeatures2"))(d, f); }
VKAPI_ATTR void VKAPI_CALL vkCmdCopyBuffer(VkCommandBuffer c, VkBuffer from, VkBuffer to, uint32_t n, const VkBufferCopy * r) { static const auto f = reinterpret_cast<PFN_vkCmdCopyBuffer>(real_instance(instance, "vkCmdCopyBuffer")); f(c, from, to, n, r); }
}
