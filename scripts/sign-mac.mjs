import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { env } from 'node:process'

// 替换 Electron 的资源后，原二进制的链接器签名已不能代表整个应用包。
// 只在明确关闭证书探测的 macOS 构建中临时签名，不干预开发者证书签名。
export default function signMac({ electronPlatformName, appOutDir, packager }) {
  if (
    electronPlatformName !== 'darwin' ||
    env.CSC_IDENTITY_AUTO_DISCOVERY !== 'false' ||
    env.CSC_LINK ||
    env.CSC_NAME ||
    packager.platformSpecificBuildOptions.identity
  )
    return

  const app = path.join(appOutDir, `${packager.appInfo.productFilename}.app`)
  const sign = (...args) => execFileSync('/usr/bin/codesign', [...args, app], { stdio: 'inherit' })
  sign('--force', '--deep', '--sign', '-', '--timestamp=none')
  sign('--verify', '--deep', '--strict')
}
