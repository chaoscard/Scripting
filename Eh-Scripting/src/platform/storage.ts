/**
 * Safe persistent key-value & file storage layer.
 * Uses Scripting `Storage` for lightweight structured state (works immediately without
 * requiring FileManager permissions), and atomic `.tmp`/`.bak` FileManager helpers
 * for large caches, tag databases, and offline downloads.
 */

let tempSeq = 0

export function storageGetJSON<T>(key: string, fallback: T): T {
  try {
    if (typeof Storage === "undefined") return fallback
    const value = Storage.get<T>(key)
    if (value === null || value === undefined) return fallback
    return value
  } catch {
    return fallback
  }
}

export function storageSetJSON<T>(key: string, value: T): boolean {
  try {
    if (typeof Storage === "undefined") return false
    return Storage.set(key, value)
  } catch {
    return false
  }
}

export function storageRemove(key: string): void {
  try {
    if (typeof Storage === "undefined") return
    if (Storage.contains(key)) {
      Storage.remove(key)
    }
  } catch {}
}

// ---------------------------------------------------------------------------
// FileManager Directory & Atomic File Helpers
// ---------------------------------------------------------------------------

const ROOT_DIR_NAME = "Eh-Scripting"

export function ensureDirectory(dirPath: string): string {
  try {
    if (!FileManager.existsSync(dirPath)) {
      FileManager.createDirectorySync(dirPath, true)
    }
  } catch {
    // Gracefully tolerate missing fileSystem permission without crashing UI render
  }
  return dirPath
}

export function getAppDataDirectory(): string {
  try {
    const base = FileManager.documentsDirectory
    return ensureDirectory(`${base}/${ROOT_DIR_NAME}`)
  } catch {
    return `${ROOT_DIR_NAME}`
  }
}

export function getAppTempDirectory(): string {
  try {
    const base = FileManager.temporaryDirectory
    return ensureDirectory(`${base}/${ROOT_DIR_NAME}`)
  } catch {
    return `${ROOT_DIR_NAME}/tmp`
  }
}

export function getPreferredCacheBaseDirectory(): string {
  try {
    const docsDir = `${FileManager.documentsDirectory}/${ROOT_DIR_NAME}/Cache`
    if (!FileManager.existsSync(docsDir)) {
      FileManager.createDirectorySync(docsDir, true)
    }
    return docsDir
  } catch {
    try {
      const tmpDir = `${FileManager.temporaryDirectory}/${ROOT_DIR_NAME}/Cache`
      if (!FileManager.existsSync(tmpDir)) {
        FileManager.createDirectorySync(tmpDir, true)
      }
      return tmpDir
    } catch {
      return `${ROOT_DIR_NAME}/Cache`
    }
  }
}

export function ensureParentDirectory(filePath: string): void {
  const slashIdx = filePath.lastIndexOf("/")
  if (slashIdx > 0) {
    const parent = filePath.slice(0, slashIdx)
    if (parent && !FileManager.existsSync(parent)) {
      FileManager.createDirectorySync(parent, true)
    }
  }
}

export function writeTextFileAtomically(filePath: string, content: string): void {
  ensureParentDirectory(filePath)
  const tempPath = `${filePath}.tmp.${Date.now()}.${++tempSeq}`
  const backupPath = `${filePath}.bak`
  try {
    FileManager.writeAsStringSync(tempPath, content)
    if (FileManager.existsSync(backupPath)) {
      try {
        FileManager.removeSync(backupPath)
      } catch {}
    }
    if (FileManager.existsSync(filePath)) {
      FileManager.renameSync(filePath, backupPath)
    }
    try {
      FileManager.renameSync(tempPath, filePath)
    } catch (err) {
      if (!FileManager.existsSync(filePath) && FileManager.existsSync(backupPath)) {
        try {
          FileManager.renameSync(backupPath, filePath)
        } catch {}
      }
      throw err
    }
    if (FileManager.existsSync(backupPath)) {
      try {
        FileManager.removeSync(backupPath)
      } catch {}
    }
  } finally {
    if (FileManager.existsSync(tempPath)) {
      try {
        FileManager.removeSync(tempPath)
      } catch {}
    }
  }
}

export function readTextFileSafe(filePath: string): string | null {
  try {
    const backupPath = `${filePath}.bak`
    if (!FileManager.existsSync(filePath) && FileManager.existsSync(backupPath)) {
      try {
        FileManager.renameSync(backupPath, filePath)
      } catch {}
    }
    if (!FileManager.existsSync(filePath)) return null
    return FileManager.readAsStringSync(filePath, "utf-8")
  } catch {
    return null
  }
}

export function writeDataFileAtomically(filePath: string, data: Data): void {
  ensureParentDirectory(filePath)
  const tempPath = `${filePath}.tmp.${Date.now()}.${++tempSeq}`
  try {
    FileManager.writeAsDataSync(tempPath, data)
    const stat = FileManager.statSync(tempPath)
    if (stat.size <= 0) {
      throw new Error("Written cache file is empty")
    }
    if (FileManager.existsSync(filePath)) {
      FileManager.removeSync(filePath)
    }
    FileManager.renameSync(tempPath, filePath)
  } finally {
    if (FileManager.existsSync(tempPath)) {
      try {
        FileManager.removeSync(tempPath)
      } catch {}
    }
  }
}
