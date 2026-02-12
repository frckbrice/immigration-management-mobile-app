const { withProjectBuildGradle } = require("@expo/config-plugins");

/**
 * Adds Maven Central and Google repositories to Android build.gradle
 * to resolve dependency resolution issues when Expo's internal Maven cache times out
 */
function addRepositoriesToBlock(gradleContent) {
  let modified = gradleContent;

  function addToRepositoriesBlock(blockContent, indent = "        ") {
    let updated = blockContent;
    if (!updated.includes("mavenCentral()")) {
      updated += `\n${indent}mavenCentral()`;
    }
    if (!updated.includes("google()")) {
      updated += `\n${indent}google()`;
    }
    return updated;
  }

  // Modify buildscript repositories
  modified = modified.replace(
    /(buildscript\s*\{[\s\S]*?repositories\s*\{)([\s\S]*?)(\s*\})/g,
    (match, start, reposBlock, end) => {
      if (
        reposBlock.includes("mavenCentral()") &&
        reposBlock.includes("google()")
      ) {
        return match;
      }
      return start + addToRepositoriesBlock(reposBlock) + end;
    },
  );

  // Modify allprojects repositories (if exists)
  modified = modified.replace(
    /(allprojects\s*\{[\s\S]*?repositories\s*\{)([\s\S]*?)(\s*\})/g,
    (match, start, reposBlock, end) => {
      if (
        reposBlock.includes("mavenCentral()") &&
        reposBlock.includes("google()")
      ) {
        return match;
      }
      return start + addToRepositoriesBlock(reposBlock, "        ") + end;
    },
  );

  return modified;
}

const withMavenRepositories = (config) => {
  return withProjectBuildGradle(config, (config) => {
    const buildGradle = config.modResults.contents;
    config.modResults.contents = addRepositoriesToBlock(buildGradle);
    return config;
  });
};

module.exports = withMavenRepositories;
