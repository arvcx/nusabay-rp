Pod::Spec.new do |s|
  s.name           = 'NusaEngine'
  s.version        = '1.0.0'
  s.summary        = 'NusaEngine native bridge for VPORT/5IVEIND engine'
  s.description    = 'Loads the 5IVEIND/VPROT GTA5 engine dylib inside the React Native app, presents the engine view and starts it.'
  s.license        = { :type => 'MIT' }
  s.author         = 'NusaBay'
  s.homepage       = 'https://github.com/arvcx/nusabay-client'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => 'https://github.com/arvcx/nusabay-client.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'UIKit', 'Metal', 'QuartzCore', 'AVFoundation', 'WebKit'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
    'SWIFT_VERSION' => '5.0'
  }
  s.source_files = "**/*.{h,m,mm,swift}"
end
