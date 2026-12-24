Pod::Spec.new do |s|
  s.name           = 'NusaDownload'
  s.version        = '1.0.0'
  s.summary        = 'Background URLSession downloader and ActivityKit Live Activity for NusaBay'
  s.description    = 'Resumable background downloads with Dynamic Island / lock screen progress.'
  s.license        = { :type => 'MIT' }
  s.author         = 'NusaBay'
  s.homepage       = 'https://github.com/arvcx/nusabay-client'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => 'https://github.com/arvcx/nusabay-client.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Foundation', 'UIKit', 'ActivityKit'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    'SWIFT_VERSION' => '5.0'
  }
  s.source_files = "**/*.{swift}"
end
