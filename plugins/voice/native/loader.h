#pragma once
#include <string>
/// Whether this computer has a Vulkan driver at all.
bool vulkan_there();
/// Where the programs compiled for the card are kept.
void keep_compiled(const std::string & path);
void save_compiled();
