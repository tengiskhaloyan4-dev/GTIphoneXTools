require 'xcodeproj'
require 'fileutils'

project_path = 'ios/App/App.xcodeproj'
project = Xcodeproj::Project.open(project_path)
app_target = project.targets.find { |target| target.name == 'App' }
abort 'App target not found' unless app_target

native_group = project.main_group.find_subpath('GTINative', true)
native_group.set_path('../../ios-native')
['SharedCommandsPlugin.swift', 'GTBridgeViewController.swift'].each do |filename|
  ref = native_group.files.find { |file| file.path == filename } || native_group.new_file(filename)
  app_target.source_build_phase.add_file_reference(ref) unless app_target.source_build_phase.files_references.include?(ref)
end

app_target.build_configurations.each do |config|
  config.build_settings['CODE_SIGN_ENTITLEMENTS'] = '../../ios-native/App.entitlements'
end

storyboard = Dir.glob('ios/App/App/**/Main.storyboard').first
if storyboard
  xml = File.read(storyboard)
  xml.gsub!('customClass="CAPBridgeViewController" customModule="Capacitor"', 'customClass="GTBridgeViewController" customModule="App"')
  File.write(storyboard, xml)
else
  abort 'Main.storyboard not found; cannot register shared keyboard plugin'
end

unless project.targets.any? { |target| target.name == 'GTKeyboard' }
  keyboard = project.new_target(:app_extension, 'GTKeyboard', 'com.gtiphonextools.app.keyboard', '14.0')
  group = project.main_group.new_group('GTKeyboard', '../../ios-keyboard')
  source = group.new_file('KeyboardViewController.swift')
  keyboard.source_build_phase.add_file_reference(source)
  keyboard.build_configurations.each do |config|
    config.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = 'com.gtiphonextools.app.keyboard'
    config.build_settings['PRODUCT_NAME'] = 'GTKeyboard'
    config.build_settings['SWIFT_VERSION'] = '5.0'
    config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '14.0'
    config.build_settings['TARGETED_DEVICE_FAMILY'] = '1,2'
    config.build_settings['INFOPLIST_FILE'] = '../../ios-keyboard/Info.plist'
    config.build_settings['GENERATE_INFOPLIST_FILE'] = 'NO'
    config.build_settings['CODE_SIGN_ENTITLEMENTS'] = '../../ios-native/App.entitlements'
    config.build_settings['SKIP_INSTALL'] = 'YES'
    config.build_settings['CODE_SIGNING_ALLOWED'] = 'NO'
  end
  app_target.add_dependency(keyboard)
  embed = app_target.new_copy_files_build_phase('Embed App Extensions')
  embed.dst_subfolder_spec = '13'
  build_file = embed.add_file_reference(keyboard.product_reference, true)
  build_file.settings = { 'ATTRIBUTES' => ['CodeSignOnCopy', 'RemoveHeadersOnCopy'] }
end

project.save
