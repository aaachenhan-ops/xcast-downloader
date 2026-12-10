cask "xcast" do
  arch arm: "arm64", intel: "x64"

  version "1.0.2"
  sha256 arm:   :no_check,
         intel: :no_check

  url "https://github.com/aaachenhan-ops/xcast-downloader/releases/download/v#{version}/XCast-#{version}-mac-#{arch}.dmg"
  name "XCast"
  desc "Native media capture workbench for X, YouTube, TikTok, Bilibili, Xiaohongshu, Douyin & Twitch"
  homepage "https://github.com/aaachenhan-ops/xcast-downloader"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :ventura"

  app "XCast.app"

  zap trash: [
    "~/Library/Application Support/xcast-downloader",
    "~/Library/Preferences/com.xcast.downloader.plist",
    "~/Library/Saved Application State/com.xcast.downloader.savedState",
  ]

  caveats <<~EOS
    XCast is an open-source build signed ad-hoc without a paid Apple Developer ID certificate.
    If macOS Gatekeeper blocks the first launch, run once:
      xattr -cr /Applications/XCast.app
  EOS
end
