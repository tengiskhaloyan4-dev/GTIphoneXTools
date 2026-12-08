require 'xcodeproj'

project_path = 'ios/App/App.xcodeproj'
project = Xcodeproj::Project.open(project_path)
app_target = project.targets.find { |target| target.name == 'App' }
abort 'App target not found' unless app_target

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
